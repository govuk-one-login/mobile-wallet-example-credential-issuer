import { getSkipNegativeTests } from "../../../src/config";

/**
 * Returns `describe.skip` when SKIP_NEGATIVE_TESTS=true, otherwise `describe`.
 * Used to skip the negative tests when signature verification is disabled in the environment under test, as they
 * would redeem the credential offer and break the happy path tests.
 */
export function getNegativeTestsDescribe(): jest.Describe {
  return getSkipNegativeTests() ? describe.skip : describe;
}
