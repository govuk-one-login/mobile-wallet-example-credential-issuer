import type { ValidationError } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asRecord,
  readBase64,
  readDate,
  readInteger,
  readRecord,
  readString,
} from "./readers";

let violations: ValidationError[];

beforeEach(() => {
  violations = [];
});

describe("asRecord", () => {
  it("returns a plain object", () => {
    const value = { a: 1 };

    expect(asRecord(value)).toBe(value);
  });

  it.each([null, undefined, "text", 1, true, ["a"]])(
    "returns undefined for %s",
    (value) => {
      expect(asRecord(value)).toBeUndefined();
    },
  );
});

describe("readRecord", () => {
  it("returns the nested object without a violation", () => {
    const nested = { a: 1 };

    expect(readRecord({ key: nested }, "key", "scope", violations)).toBe(
      nested,
    );
    expect(violations).toStrictEqual([]);
  });

  it("records a violation with the scoped field path", () => {
    expect(
      readRecord({ key: "text" }, "key", "scope", violations),
    ).toBeUndefined();
    expect(violations).toStrictEqual([
      { field: "scope.key", message: "must be an object" },
    ]);
  });

  it("uses the key alone as the field path when the scope is empty", () => {
    readRecord({}, "key", "", violations);

    expect(violations).toStrictEqual([
      { field: "key", message: "must be an object" },
    ]);
  });
});

describe("readString", () => {
  it("returns the string", () => {
    expect(readString({ key: "value" }, "key", "scope", violations)).toBe(
      "value",
    );
    expect(violations).toStrictEqual([]);
  });

  it.each([undefined, null, 5, {}])(
    "records a violation and returns a placeholder for %s",
    (value) => {
      expect(readString({ key: value }, "key", "scope", violations)).toBe("");
      expect(violations).toStrictEqual([
        { field: "scope.key", message: "must be a string" },
      ]);
    },
  );
});

describe("readInteger", () => {
  it.each([-5, 0, 10])("returns %s within the bounds", (value) => {
    expect(
      readInteger({ key: value }, "key", "scope", violations, -5, 10),
    ).toBe(value);
    expect(violations).toStrictEqual([]);
  });

  it.each([
    ["a string", "1"],
    ["a missing value", undefined],
    ["a fraction", 1.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a value below the minimum", -6],
    ["a value above the maximum", 11],
  ])(
    "records a violation and returns the minimum for %s",
    (_description, value) => {
      expect(
        readInteger({ key: value }, "key", "scope", violations, -5, 10),
      ).toBe(-5);
      expect(violations).toStrictEqual([
        {
          field: "scope.key",
          message: "must be an integer between -5 and 10",
        },
      ]);
    },
  );
});

describe("readBase64", () => {
  it("returns the decoded bytes", () => {
    expect(
      readBase64({ key: "AQID" }, "key", "scope", violations),
    ).toStrictEqual(new Uint8Array([1, 2, 3]));
    expect(violations).toStrictEqual([]);
  });

  it.each([undefined, 5, "not base64!"])(
    "records a violation and returns empty bytes for %s",
    (value) => {
      expect(
        readBase64({ key: value }, "key", "scope", violations),
      ).toStrictEqual(new Uint8Array());
      expect(violations).toStrictEqual([
        { field: "scope.key", message: "must be a base64 encoded value" },
      ]);
    },
  );
});

describe("readDate", () => {
  it("returns the date at UTC midnight", () => {
    expect(
      readDate({ key: "15-06-1990" }, "key", "scope", violations),
    ).toStrictEqual(new Date("1990-06-15T00:00:00.000Z"));
    expect(violations).toStrictEqual([]);
  });

  it.each([undefined, 5, "31-02-2024", "1990-06-15"])(
    "records a violation and returns a placeholder for %s",
    (value) => {
      expect(
        readDate({ key: value }, "key", "scope", violations),
      ).toStrictEqual(new Date(0));
      expect(violations).toStrictEqual([
        {
          field: "scope.key",
          message: "must be a real date in dd-MM-yyyy format",
        },
      ]);
    },
  );
});
