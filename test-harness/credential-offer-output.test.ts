/// <reference types="node" />
import { readFileSync } from "node:fs";
import { isValidCredentialOffer } from "./test/helpers/credentialOffer/isValidCredentialOffer";

/*
Runs inside the pipeline test container (see run-container-tests.sh) after run-pipeline-tests.sh. Checks that the
script output contains a valid credential offer. SCRIPT_OUTPUT_FILE is the file the script output was saved to.
*/

describe("run-pipeline-tests.sh output", () => {
  it("contains a valid credential offer", () => {
    const output = readFileSync(process.env.SCRIPT_OUTPUT_FILE ?? "", "utf8");

    const match = /CREDENTIAL_OFFER_DEEP_LINK=(\S+)/.exec(output);
    expect(match).not.toBeNull();
    expect(isValidCredentialOffer(match![1])).toBe(true);
  });
});
