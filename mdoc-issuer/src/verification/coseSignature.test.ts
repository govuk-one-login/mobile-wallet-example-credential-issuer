import { buildMdoc } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { toMdocInput } from "../mapping";
import {
  TEST_SIGNING_KEY_PAIR,
  createTestSigner,
  validRequest,
} from "../test-helpers";
import { verifyCoseSignature } from "./coseSignature";
import { decodeMdoc } from "./decodeMdoc";

async function coseSign1(keyPair = TEST_SIGNING_KEY_PAIR) {
  const { input } = toMdocInput(validRequest(), new Date());
  const mdoc = await buildMdoc(input, createTestSigner(keyPair).signer);
  return decodeMdoc(mdoc.asBytes()).coseSign1;
}

describe("verifyCoseSignature", () => {
  it("accepts a signature made by the matching key", async () => {
    expect(
      verifyCoseSignature(await coseSign1(), TEST_SIGNING_KEY_PAIR.publicKey),
    ).toBe(true);
  });

  it("rejects a signature made by a different key", async () => {
    const otherKeyPair = generateKeyPairSync("ec", { namedCurve: "P-256" });

    expect(
      verifyCoseSignature(
        await coseSign1(otherKeyPair),
        TEST_SIGNING_KEY_PAIR.publicKey,
      ),
    ).toBe(false);
  });

  it("rejects a signature when the payload has changed", async () => {
    const original = await coseSign1();
    const payload = new Uint8Array(original.payload);
    payload[payload.length - 1] = (payload[payload.length - 1] ?? 0) ^ 0xff;

    expect(
      verifyCoseSignature(
        { ...original, payload },
        TEST_SIGNING_KEY_PAIR.publicKey,
      ),
    ).toBe(false);
  });
});
