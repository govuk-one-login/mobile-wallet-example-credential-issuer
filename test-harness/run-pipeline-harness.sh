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
#   CFN_CredIssuerCredentialStoreUrl  Document builder host              -> DOCUMENT_BUILDER_URL
# Each can be overridden by setting CRI_URL / TEST_HARNESS_URL / CLIENT_ID directly (e.g. for local runs).
# Each run needs a document in the issuer's document store. By default one is created by calling the document
# builder's unauthenticated GET /dvs/build-driving-licence (build only: the route is disabled in staging).
# Other optional variables:
#   HARNESS_ITEM_ID              Use this existing document itemId instead of creating one (needed in staging)
#   WALLET_SUBJECT_ID            Wallet subject ID used for the credential offers
#   TEST_ENVIRONMENT             Set by the pipeline. The negative tests are skipped when this is 'build'
#   HARNESS_SKIP_NEGATIVE_TESTS  'true'/'false' to override whether the "Credential (Invalid Requests)" tests are skipped
#   REPORT_DIR                   Where JUnit reports are copied (default $TEST_REPORT_ABSOLUTE_DIR, set by the pipeline; else /results)
set -uo pipefail

cd "$(dirname "$0")"

log_info() { echo "[INFO] $1"; }
log_error() { echo "[ERROR] $1" >&2; }

CRI_URL="${CRI_URL:-${CFN_CredIssuerFriendlyUrl:-}}"
TEST_HARNESS_URL="${TEST_HARNESS_URL:-${CFN_CredIssuerAuthServerUrl:-}}"
CLIENT_ID="${CLIENT_ID:-${CFN_CredIssuerOidcClientId:-}}"
DOCUMENT_BUILDER_URL="${DOCUMENT_BUILDER_URL:-${CFN_CredIssuerCredentialStoreUrl:-}}"
HARNESS_ITEM_ID="${HARNESS_ITEM_ID:-}"
WALLET_SUBJECT_ID="${WALLET_SUBJECT_ID:-urn:fdc:wallet.account.gov.uk:2024:DtPT8x-dp_73tnlY3KNTiCitziN9GEherD16bqxNt9i}"
REPORT_DIR="${REPORT_DIR:-${TEST_REPORT_ABSOLUTE_DIR:-/results}}"
PORT="${PORT:-3001}"

missing=0
for pair in "CRI_URL:CFN_CredIssuerFriendlyUrl" "TEST_HARNESS_URL:CFN_CredIssuerAuthServerUrl" "CLIENT_ID:CFN_CredIssuerOidcClientId"; do
  var="${pair%%:*}"
  if [[ -z "${!var}" ]]; then
    log_error "${var} is not set (expected from stack output via ${pair##*:})"
    missing=1
  fi
done
if [[ -z "$HARNESS_ITEM_ID" && -z "$DOCUMENT_BUILDER_URL" ]]; then
  log_error "DOCUMENT_BUILDER_URL is not set (expected from stack output via CFN_CredIssuerCredentialStoreUrl) and HARNESS_ITEM_ID is not set"
  missing=1
fi
[[ "$missing" -eq 0 ]] || exit 1

# Accept the bare host (the CredIssuerFriendlyUrl stack output) as well as a full URL
if [[ "$CRI_URL" != http://* && "$CRI_URL" != https://* ]]; then
  CRI_URL="https://${CRI_URL}"
fi
if [[ -n "$DOCUMENT_BUILDER_URL" && "$DOCUMENT_BUILDER_URL" != http://* && "$DOCUMENT_BUILDER_URL" != https://* ]]; then
  DOCUMENT_BUILDER_URL="https://${DOCUMENT_BUILDER_URL}"
fi

# type|format. Only mdoc is run in the pipeline. The document created below is a Mobile Driving Licence.
CREDENTIALS=(
  "org.iso.18013.5.1.mDL|mdoc"
)

# Creates a default mDL document via the document builder and prints its itemId.
# The route responds 302 to /dvs/view-credential-offer/<itemId>?type=...
create_document() {
  local result status location
  if ! result=$(curl -sS --retry 3 --retry-delay 2 --max-redirs 0 -o /dev/null \
    -w '%{http_code} %{redirect_url}' "${DOCUMENT_BUILDER_URL}/dvs/build-driving-licence"); then
    log_error "Could not reach the document builder at ${DOCUMENT_BUILDER_URL}"
    return 1
  fi
  status="${result%% *}"
  location="${result#* }"
  if [[ "$status" != "302" ]]; then
    log_error "Document builder returned HTTP ${status} (expected 302) from /dvs/build-driving-licence"
    return 1
  fi
  if ! grep -Eo '/dvs/view-credential-offer/[0-9a-fA-F-]{36}' <<< "$location" | grep -Eo '[0-9a-fA-F-]{36}$'; then
    log_error "No itemId in the document builder redirect (${location}); the DVS route is disabled in some environments (e.g. staging) - set HARNESS_ITEM_ID"
    return 1
  fi
}

# Signature verification is disabled in build, so the negative tests would redeem the offer and break the happy path
# tests. Skip them there (the harness reads SKIP_NEGATIVE_TESTS).
if [[ -z "${HARNESS_SKIP_NEGATIVE_TESTS:-}" ]]; then
  if [[ "${TEST_ENVIRONMENT:-}" == "build" ]]; then HARNESS_SKIP_NEGATIVE_TESTS=true; else HARNESS_SKIP_NEGATIVE_TESTS=false; fi
fi
export SKIP_NEGATIVE_TESTS="$HARNESS_SKIP_NEGATIVE_TESTS"
if [[ "$SKIP_NEGATIVE_TESTS" == "true" ]]; then
  log_info "Skipping 'Credential (Invalid Requests)' tests"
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
  IFS='|' read -r type format <<< "$entry"
  log_info "=== Test harness: ${type} (${format}) ==="

  if [[ -n "$HARNESS_ITEM_ID" ]]; then
    item_id="$HARNESS_ITEM_ID"
  elif ! item_id=$(create_document); then
    overall=1
    continue
  fi
  log_info "Using document itemId ${item_id}"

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
  npm run test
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
