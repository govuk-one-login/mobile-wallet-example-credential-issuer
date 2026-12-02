#!/bin/bash
# Runs the test harness against an Example Credential Issuer deployed in an AWS environment.
# Intended to run inside the pipeline test container (test-harness/Dockerfile.harness-test),
# not on a developer machine (use run-test-harness.sh for that).
#
# For the mDL (mdoc) credential it: fetches a fresh credential offer from the deployed CRI, starts the harness
# server, runs the harness test suite, then stops the server. Exits non-zero if any run fails.
#
# Configuration comes from the CRI stack outputs, which the pipeline passes in as CFN_<OutputName>:
#   CFN_CredIssuerFriendlyUrl    CRI host (bare host or URL)             -> CRI_URL
#   CFN_CredIssuerAuthServerUrl  Authorisation server URL                -> TEST_HARNESS_URL
#   CFN_CredIssuerOidcClientId   OIDC client ID                          -> CLIENT_ID
# Each can be overridden by setting CRI_URL / TEST_HARNESS_URL / CLIENT_ID directly (e.g. for local runs).
# Other optional variables:
#   WALLET_SUBJECT_ID            Wallet subject ID used for the credential offers
#   HARNESS_SKIP_NEGATIVE_TESTS  'true' to skip the "Credential (Invalid Requests)" tests (see test-harness/README.md)
#   REPORT_DIR                   Where JUnit reports are copied (default /results)
set -uo pipefail

cd "$(dirname "$0")"

log_info() { echo "[INFO] $1"; }
log_error() { echo "[ERROR] $1" >&2; }

CRI_URL="${CRI_URL:-${CFN_CredIssuerFriendlyUrl:-}}"
TEST_HARNESS_URL="${TEST_HARNESS_URL:-${CFN_CredIssuerAuthServerUrl:-}}"
CLIENT_ID="${CLIENT_ID:-${CFN_CredIssuerOidcClientId:-}}"
WALLET_SUBJECT_ID="${WALLET_SUBJECT_ID:-urn:fdc:wallet.account.gov.uk:2024:DtPT8x-dp_73tnlY3KNTiCitziN9GEherD16bqxNt9i}"
REPORT_DIR="${REPORT_DIR:-/results}"
PORT="${PORT:-3001}"

missing=0
for pair in "CRI_URL:CFN_CredIssuerFriendlyUrl" "TEST_HARNESS_URL:CFN_CredIssuerAuthServerUrl" "CLIENT_ID:CFN_CredIssuerOidcClientId"; do
  var="${pair%%:*}"
  if [[ -z "${!var}" ]]; then
    log_error "${var} is not set (expected from stack output via ${pair##*:})"
    missing=1
  fi
done
[[ "$missing" -eq 0 ]] || exit 1

# Accept the bare host (the CredIssuerFriendlyUrl stack output) as well as a full URL
if [[ "$CRI_URL" != http://* && "$CRI_URL" != https://* ]]; then
  CRI_URL="https://${CRI_URL}"
fi

# type|format|itemId (mDL entry from .github/workflows/example-credential-issuer-integration-tests.yml)
# Only mdoc is run in the pipeline.
CREDENTIALS=(
  "org.iso.18013.5.1.mDL|mdoc|03266ff7-2cbc-4e26-874d-5a80eb6daf7d"
)

JEST_ARGS=()
if [[ "${HARNESS_SKIP_NEGATIVE_TESTS:-false}" == "true" ]]; then
  log_info "Skipping 'Credential (Invalid Requests)' tests"
  JEST_ARGS+=(--testNamePattern '^(?!.*Credential \(Invalid Requests\))')
fi

mkdir -p "$REPORT_DIR"

log_info "CRI URL: $CRI_URL"
log_info "Test harness URL: $TEST_HARNESS_URL"

SERVER_PID=""
stop_server() {
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
    SERVER_PID=""
  fi
}
trap stop_server EXIT

overall=0
for entry in "${CREDENTIALS[@]}"; do
  IFS='|' read -r type format item_id <<< "$entry"
  log_info "=== Test harness: ${type} (${format}) ==="

  if ! offer=$(curl -fsS --retry 3 --retry-delay 2 --get "${CRI_URL}/credential_offer" \
    -H "Accept: application/json" \
    --data-urlencode "walletSubjectId=${WALLET_SUBJECT_ID}" \
    --data-urlencode "itemId=${item_id}" \
    --data-urlencode "credentialType=${type}"); then
    log_error "Failed to get a credential offer for ${type}"
    overall=1
    continue
  fi
  offer="${offer//\"/}"

  export PORT TEST_HARNESS_URL CRI_URL CLIENT_ID WALLET_SUBJECT_ID
  export CREDENTIAL_OFFER_DEEP_LINK="$offer"
  export CREDENTIAL_FORMAT="$format"
  export HAS_NOTIFICATION_ENDPOINT="true"

  server_log="/tmp/test-harness-server-${format}.log"
  npm run execute > "$server_log" 2>&1 &
  SERVER_PID=$!

  ready=false
  for _ in $(seq 1 30); do
    if curl -s -o /dev/null "http://localhost:${PORT}/"; then ready=true; break; fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
    sleep 1
  done
  if [[ "$ready" != "true" ]]; then
    log_error "Test harness server did not start:"
    cat "$server_log" >&2
    stop_server
    overall=1
    continue
  fi

  rm -f results/report.xml
  npm run test -- "${JEST_ARGS[@]}"
  rc=$?
  stop_server

  [[ -f results/report.xml ]] && cp results/report.xml "${REPORT_DIR}/report-${format}.xml"
  if [[ "$rc" -ne 0 ]]; then
    log_error "Test harness failed for ${type} (exit ${rc})"
    overall=1
  else
    log_info "Test harness passed for ${type}"
  fi
done

exit "$overall"
