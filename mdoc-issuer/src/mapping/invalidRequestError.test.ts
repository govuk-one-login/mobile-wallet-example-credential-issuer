import { describe, expect, it } from "vitest";
import { InvalidRequestError } from "./invalidRequestError";

describe("InvalidRequestError", () => {
  it("is an Error that carries the violations", () => {
    const violations = [{ field: "document", message: "must be an object" }];

    const error = new InvalidRequestError(violations);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("InvalidRequestError");
    expect(error.message).toBe("Request validation failed");
    expect(error.violations).toStrictEqual(violations);
  });
});
