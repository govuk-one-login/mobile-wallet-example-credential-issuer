import { encode } from "cbor2";
import { verify, type KeyObject } from "node:crypto";
import type { CoseSign1 } from "./decodeMdoc";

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
