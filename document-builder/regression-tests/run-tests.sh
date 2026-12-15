#!/bin/bash
set -euo pipefail

case "${TEST_ENVIRONMENT:-}" in
  dev|build)
    ;;
  *)
    echo "Unsupported or missing TEST_ENVIRONMENT: ${TEST_ENVIRONMENT:-}" >&2
    exit 1
    ;;
esac

if [[ -z "${BASE_URL:-}" ]]; then
  if [[ -z "${CFN_DocBuilderFriendlyUrl:-}" ]]; then
    echo "BASE_URL or CFN_DocBuilderFriendlyUrl must be set" >&2
    exit 1
  fi

  BASE_URL="https://${CFN_DocBuilderFriendlyUrl}"
fi

REPORT_DIR="${TEST_REPORT_ABSOLUTE_DIR:-/results}"
mkdir -p "$REPORT_DIR"
if [[ ! -w "$REPORT_DIR" ]]; then
  echo "Test report directory is not writable: $REPORT_DIR" >&2
  exit 1
fi

export BASE_URL
export PLAYWRIGHT_JUNIT_OUTPUT_FILE="${REPORT_DIR%/}/regression.xml"

cd /regression-tests
exec ./node_modules/.bin/playwright test