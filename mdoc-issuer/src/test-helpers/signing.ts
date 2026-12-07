import type { SigningFunction } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { encode } from "cbor2";
import { generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import type { CoseSign1 } from "./decodeMdoc";

export interface TestSigner {
  signer: SigningFunction;
  publicKey: KeyObject;
}

export function createTestSigner(): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  return {
    publicKey,
    signer: (toBeSigned) =>
      Promise.resolve(
        new Uint8Array(
          sign("sha256", toBeSigned, {
            key: privateKey,
            dsaEncoding: "ieee-p1363",
          }),
        ),
      ),
  };
}

export function verifyCoseSignature(
  { protectedHeader, payload, signature }: CoseSign1,
  publicKey: KeyObject,
): boolean {
  const toBeSigned = encode([
    "Signature1",
    protectedHeader,
    new Uint8Array(),
    payload,
  ]);
  return verify(
    "sha256",
    toBeSigned,
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    signature,
  );
}
