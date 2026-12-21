import { SignCommand } from "@aws-sdk/client-kms";
import type { SigningFunction } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { createHash } from "node:crypto";
import { derToRaw } from "./derToRaw";
import { createKmsClient } from "./kmsClient";

const kms = createKmsClient(process.env);

export function createKmsSigner(keyArn: string): SigningFunction {
  return async (toBeSigned) => {
    const { Signature } = await kms.send(
      new SignCommand({
        KeyId: keyArn,
        Message: createHash("sha256").update(toBeSigned).digest(),
        MessageType: "DIGEST",
        SigningAlgorithm: "ECDSA_SHA_256",
      }),
    );
    if (Signature === undefined) {
      throw new Error("KMS returned no signature");
    }
    return derToRaw(Signature);
  };
}
