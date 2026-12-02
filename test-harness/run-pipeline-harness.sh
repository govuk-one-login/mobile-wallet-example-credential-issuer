#!/bin/bash
# Runs the test harness against an Example Credential Issuer deployed in an AWS environment.
# Intended to run inside the pipeline test container (example-credential-issuer/Dockerfile.harness-test),
# not on a developer machine (use run-test-harness.sh for that).
#
# For each credential type it: fetches a fresh credential offer from the deployed CRI, starts the harness
# server, runs the harness test suite, then stops the server. Exits non-zero if any run fails.
#
# Environment variables:
#   ENVIRONMENT                  Required unless CRI_URL and TEST_HARNESS_URL are both set: build | staging
#   CRI_URL                      Override the CRI base URL (default derived from ENVIRONMENT)
#   TEST_HARNESS_URL             Override the harness URL / authorisation server URL (default derived from ENVIRONMENT)
#   CLIENT_ID                    Override the OIDC client ID (default read from SSM /wallet-doc-builder/Config/OIDC/Client/Id)
#   WALLET_SUBJECT_ID            Wallet subject ID used for the credential offers
#   HARNESS_SKIP_NEGATIVE_TESTS  'true' to skip the "Credential (Invalid Requests)" tests (see test-harness/README.md)
#   REPORT_DIR                   Where JUnit reports are copied (default /results)
set -uo pipefail

cd "$(dirname "$0")"

log_info() { echo "[INFO] $1"; }
log_error() { echo "[ERROR] $1" >&2; }

ENVIRONMENT="${ENVIRONMENT:-}"
CRI_URL="${CRI_URL:-}"
TEST_HARNESS_URL="${TEST_HARNESS_URL:-}"
CLIENT_ID="${CLIENT_ID:-}"
WALLET_SUBJECT_ID="${WALLET_SUBJECT_ID:-urn:fdc:wallet.account.gov.uk:2024:DtPT8x-dp_73tnlY3KNTiCitziN9GEherD16bqxNt9i}"
REPORT_DIR="${REPORT_DIR:-/results}"
PORT="${PORT:-3001}"

# Defaults taken from example-credential-issuer/deploy/template.yaml (SelfUrl / AuthServerUrl mappings)
if [[ -z "$CRI_URL" || -z "$TEST_HARNESS_URL" ]]; then
  case "$ENVIRONMENT" in
    build)
      CRI_URL="${CRI_URL:-https://example-credential-issuer.wallet-onboarding.build.account.gov.uk}"
      TEST_HARNESS_URL="${TEST_HARNESS_URL:-https://sts-mock.wallet-onboarding.build.account.gov.uk}"
      ;;
    staging)
      CRI_URL="${CRI_URL:-https://example-credential-issuer.wallet-onboarding.staging.account.gov.uk}"
      TEST_HARNESS_URL="${TEST_HARNESS_URL:-https://token.staging.account.gov.uk}"
      ;;
    *)
      log_error "ENVIRONMENT must be 'build' or 'staging' (got '${ENVIRONMENT}') unless CRI_URL and TEST_HARNESS_URL are set"
      exit 1
      ;;
  esac
fi

if [[ -z "$CLIENT_ID" ]]; then
  log_info "Reading client ID from SSM"
  if ! CLIENT_ID=$(aws ssm get-parameter \
    --name "/wallet-doc-builder/Config/OIDC/Client/Id" \
    --query 'Parameter.Value' --output text --region eu-west-2); then
    log_error "Could not read the client ID from SSM; set CLIENT_ID or grant ssm:GetParameter to the test role"
    exit 1
  fi
fi

# type|format|itemId (same credentials as .github/workflows/example-credential-issuer-integration-tests.yml)
CREDENTIALS=(
  "DigitalVeteranCard|jwt|24f79283-7aae-43d8-9ed9-58f28c05ce63"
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
