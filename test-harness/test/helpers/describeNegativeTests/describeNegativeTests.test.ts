import { getNegativeTestsDescribe } from "./describeNegativeTests";

describe("getNegativeTestsDescribe", () => {
  afterEach(() => {
    delete process.env.SKIP_NEGATIVE_TESTS;
  });

  it("should return describe when SKIP_NEGATIVE_TESTS is not set", () => {
    expect(getNegativeTestsDescribe()).toBe(describe);
  });

  it("should return describe.skip when SKIP_NEGATIVE_TESTS is 'true'", () => {
    process.env.SKIP_NEGATIVE_TESTS = "true";
    expect(getNegativeTestsDescribe()).toBe(describe.skip);
  });
});
