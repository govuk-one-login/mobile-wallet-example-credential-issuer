import type { SigningFunction } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { sign, type KeyObject } from "node:crypto";
import { TEST_SIGNING_KEY_PAIR } from "./fixtures";

export interface TestSigner {
  signer: SigningFunction;
  publicKey: KeyObject;
}

/** Signs with the key behind CERTIFICATE_BYTES unless another key pair is given. */
export function createTestSigner(
  keyPair: {
    privateKey: KeyObject;
    publicKey: KeyObject;
  } = TEST_SIGNING_KEY_PAIR,
): TestSigner {
  return {
    publicKey: keyPair.publicKey,
    signer: (toBeSigned) =>
      Promise.resolve(
        new Uint8Array(
          sign("sha256", toBeSigned, {
            key: keyPair.privateKey,
            dsaEncoding: "ieee-p1363",
          }),
        ),
      ),
  };
}
