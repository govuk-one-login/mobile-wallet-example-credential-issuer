#!/bin/bash
# Entry point of the pipeline test container (exposed as /run-tests.sh).
# Runs run-pipeline-tests.sh to create a credential offer, then runs credential-offer-output.test.ts to check that the
# script output contains a valid credential offer. The JUnit report is copied to $TEST_REPORT_ABSOLUTE_DIR
# (set by the pipeline; else /results) so the pipeline publishes it.
set -uo pipefail

cd "$(dirname "$0")"

REPORT_DIR="${REPORT_DIR:-${TEST_REPORT_ABSOLUTE_DIR:-/results}}"
export SCRIPT_OUTPUT_FILE="/tmp/run-pipeline-tests-output.log"

./run-pipeline-tests.sh 2>&1 | tee "$SCRIPT_OUTPUT_FILE"
script_rc=${PIPESTATUS[0]}
if [[ "$script_rc" -ne 0 ]]; then
  echo "[ERROR] run-pipeline-tests.sh failed (exit ${script_rc}), not running the output test" >&2
  exit 1
fi

mkdir -p "$REPORT_DIR"
rm -f results/report.xml
npx jest --testPathPatterns=credential-offer-output --coverage=false
test_rc=$?

[[ -f results/report.xml ]] && cp results/report.xml "${REPORT_DIR}/report-credential-offer.xml"
[[ "$test_rc" -eq 0 ]] || exit 1
