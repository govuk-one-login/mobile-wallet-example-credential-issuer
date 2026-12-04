#!/bin/bash
# Creates a credential offer against an Example Credential Issuer deployed in an AWS environment.
# Intended to run inside the pipeline test container (test-harness/Dockerfile.test, which exposes it as /run-tests.sh),
# not on a developer machine (use run-test-harness.sh for that).
#
# NOTE: this script does NOT run the test harness (scope change). It only creates a document and fetches a credential
# offer for the mDL (mdoc) credential, and prints the offer. Exits non-zero if either step fails.
# See docs/pipeline-test-harness-context.md ("Reintegrating the test harness") for how to put the harness run back.
#
# Configuration comes from the CRI stack outputs, which the pipeline passes in as CFN_<OutputName>:
#   CFN_CredIssuerFriendlyUrl         CRI host (bare host or URL)    -> CRI_URL
#   CFN_CredIssuerCredentialStoreUrl  Document builder host          -> DOCUMENT_BUILDER_URL
# Each can be overridden by setting CRI_URL / DOCUMENT_BUILDER_URL directly (e.g. for local runs).
# Each offer needs a document in the issuer's document store. One is created by calling the document builder's
# unauthenticated GET /dvs/build-driving-licence.
# Other optional variables:
#   WALLET_SUBJECT_ID            Wallet subject ID used for the credential offer
set -uo pipefail

log_info() { echo "[INFO] $1"; }
log_error() { echo "[ERROR] $1" >&2; }

CRI_URL="${CRI_URL:-${CFN_CredIssuerFriendlyUrl:-}}"
DOCUMENT_BUILDER_URL="${DOCUMENT_BUILDER_URL:-${CFN_CredIssuerCredentialStoreUrl:-}}"
WALLET_SUBJECT_ID="${WALLET_SUBJECT_ID:-urn:fdc:wallet.account.gov.uk:2024:DtPT8x-dp_73tnlY3KNTiCitziN9GEherD16bqxNt9i}"

missing=0
if [[ -z "$CRI_URL" ]]; then
  log_error "CRI_URL is not set (expected from stack output via CFN_CredIssuerFriendlyUrl)"
  missing=1
fi
if [[ -z "$DOCUMENT_BUILDER_URL" ]]; then
  log_error "DOCUMENT_BUILDER_URL is not set (expected from stack output via CFN_CredIssuerCredentialStoreUrl)"
  missing=1
fi
[[ "$missing" -eq 0 ]] || exit 1

# Accept the bare host (the stack outputs) as well as a full URL
if [[ "$CRI_URL" != http://* && "$CRI_URL" != https://* ]]; then
  CRI_URL="https://${CRI_URL}"
fi
if [[ "$DOCUMENT_BUILDER_URL" != http://* && "$DOCUMENT_BUILDER_URL" != https://* ]]; then
  DOCUMENT_BUILDER_URL="https://${DOCUMENT_BUILDER_URL}"
fi

# type|format. Only mdoc is used in the pipeline. The document created below is a Mobile Driving Licence.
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
    log_error "No itemId in the document builder redirect (${location})"
    return 1
  fi
}

log_info "CRI URL: $CRI_URL"
log_info "Document builder URL: $DOCUMENT_BUILDER_URL"

overall=0
for entry in "${CREDENTIALS[@]}"; do
  IFS='|' read -r type format <<< "$entry"
  log_info "=== Credential offer: ${type} (${format}) ==="

  if ! item_id=$(create_document); then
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
  # The issuer returns the deep link as a JSON string
  offer="${offer//\"/}"

  log_info "Credential offer created for ${type}"
  log_info "CREDENTIAL_OFFER_DEEP_LINK=${offer}"
done

exit "$overall"
