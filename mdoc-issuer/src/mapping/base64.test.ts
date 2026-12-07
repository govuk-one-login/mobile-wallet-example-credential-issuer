import { describe, expect, it } from "vitest";
import { decodeBase64 } from "./base64";

describe("decodeBase64", () => {
  it.each([
    ["no padding", "AQID", [1, 2, 3]],
    ["one padding character", "AQI=", [1, 2]],
    ["two padding characters", "AQ==", [1]],
    ["the plus and slash characters", "+/8=", [0xfb, 0xff]],
    ["an empty string", "", []],
  ])("decodes %s", (_description, value, expected) => {
    expect(decodeBase64(value)).toStrictEqual(new Uint8Array(expected));
  });

  it.each([
    ["missing padding", "AQI"],
    ["too much padding", "A==="],
    ["base64url characters", "-_8="],
    ["a character outside the alphabet", "AQ!="],
    ["whitespace", "AQID\n"],
    ["padding in the middle", "AQ==AQID"],
  ])("rejects %s", (_description, value) => {
    expect(decodeBase64(value)).toBeUndefined();
  });

  it("returns a Uint8Array that is not a Buffer", () => {
    const decoded = decodeBase64("AQID");

    expect(Buffer.isBuffer(decoded)).toBe(false);
    expect(decoded).toBeInstanceOf(Uint8Array);
  });
});
