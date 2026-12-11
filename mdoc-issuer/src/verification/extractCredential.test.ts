import { describe, expect, it } from "vitest";
import { extractCredential } from "./extractCredential";

describe("extractCredential", () => {
  it("returns a bare credential without surrounding whitespace", () => {
    expect(extractCredential("  abc-DEF_123\n")).toBe("abc-DEF_123");
  });

  it("returns the credential from a Lambda response", () => {
    expect(extractCredential('{"credential":"abc-DEF_123"}\n')).toBe(
      "abc-DEF_123",
    );
  });

  it.each([
    ['{"error":{"message":"document must be an object"}}'],
    ["{}"],
    ['{"credential":5}'],
  ])("rejects the Lambda response %s", (response) => {
    expect(() => extractCredential(response)).toThrow(
      `response has no credential: ${response}`,
    );
  });
});
