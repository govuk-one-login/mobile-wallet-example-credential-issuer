import { describe, expect, it } from "vitest";
import { parseDdMmYyyy } from "./dates";

describe("parseDdMmYyyy", () => {
  it("returns the date at UTC midnight", () => {
    expect(parseDdMmYyyy("15-06-1990")).toStrictEqual(
      new Date("1990-06-15T00:00:00.000Z"),
    );
  });

  it("accepts a leap day in a leap year", () => {
    expect(parseDdMmYyyy("29-02-2024")).toStrictEqual(
      new Date("2024-02-29T00:00:00.000Z"),
    );
  });

  it.each([
    ["a leap day in a non leap year", "29-02-2023"],
    ["a day that does not exist in the month", "31-04-2024"],
    ["day zero", "00-01-2024"],
    ["month zero", "01-00-2024"],
    ["month thirteen", "01-13-2024"],
    ["a year below 100", "01-01-0050"],
    ["single digit parts", "1-1-2024"],
    ["a year first format", "2024-01-01"],
    ["a slash separator", "01/01/2024"],
    ["surrounding whitespace", " 01-01-2024"],
    ["an empty string", ""],
  ])("rejects %s", (_description, value) => {
    expect(parseDdMmYyyy(value)).toBeUndefined();
  });
});
