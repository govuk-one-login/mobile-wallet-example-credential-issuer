import { generateKeyPairSync, sign, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { derToRaw } from "./derToRaw";

function der(r: number[], s: number[]): Uint8Array {
  const body = [0x02, r.length, ...r, 0x02, s.length, ...s];
  return new Uint8Array([0x30, body.length, ...body]);
}

const filled = (length: number, value: number) =>
  new Array<number>(length).fill(value);

describe("derToRaw", () => {
  it("converts real ECDSA signatures into verifiable r||s signatures", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    const message = Buffer.from("message to sign");

    for (let attempt = 0; attempt < 50; attempt++) {
      const derSignature = sign("sha256", message, {
        key: privateKey,
        dsaEncoding: "der",
      });

      const raw = derToRaw(new Uint8Array(derSignature));

      expect(raw).toHaveLength(64);
      expect(
        verify(
          "sha256",
          message,
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          raw,
        ),
      ).toBe(true);
    }
  });

  it("left pads components shorter than 32 bytes", () => {
    const raw = derToRaw(der([0x01], [0x02, 0x03]));

    expect(raw).toStrictEqual(
      new Uint8Array([...filled(31, 0), 1, ...filled(30, 0), 2, 3]),
    );
  });

  it("strips the leading zero of a 33 byte component", () => {
    const raw = derToRaw(der([0x00, 0x80, ...filled(31, 7)], [0x05]));

    expect(raw).toStrictEqual(
      new Uint8Array([0x80, ...filled(31, 7), ...filled(31, 0), 5]),
    );
  });

  it("returns a plain Uint8Array and not a Buffer", () => {
    const raw = derToRaw(der([1], [2]));

    expect(Buffer.isBuffer(raw)).toBe(false);
    expect(raw).toBeInstanceOf(Uint8Array);
  });

  it.each([
    ["a missing sequence tag", new Uint8Array([0x31, 0x06, 2, 1, 1, 2, 1, 2])],
    ["a wrong sequence length", new Uint8Array([0x30, 0x09, 2, 1, 1, 2, 1, 2])],
    [
      "a missing integer tag for r",
      new Uint8Array([0x30, 0x06, 3, 1, 1, 2, 1, 2]),
    ],
    [
      "a missing integer tag for s",
      new Uint8Array([0x30, 0x06, 2, 1, 1, 3, 1, 2]),
    ],
    [
      "an integer that runs past the end",
      new Uint8Array([0x30, 0x06, 2, 1, 1, 2, 5, 2]),
    ],
    ["a missing length for s", new Uint8Array([0x30, 0x04, 2, 1, 1, 2])],
    ["trailing bytes", new Uint8Array([0x30, 0x07, 2, 1, 1, 2, 1, 2, 0xff])],
    [
      "a 33 byte component without a leading zero",
      der([0x01, ...filled(32, 7)], [1]),
    ],
    ["a component longer than 33 bytes", der(filled(34, 0), [1])],
  ])("rejects %s", (_description, signature) => {
    expect(() => derToRaw(signature)).toThrow(
      "Invalid DER encoded ECDSA signature",
    );
  });
});
