import { KMSClient, SignCommand } from "@aws-sdk/client-kms";
import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-vitest/extend";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { SIGNING_KEY_ARN } from "../test-helpers";
import { createKmsSigner } from "./kmsSigner";

const kmsMock = mockClient(KMSClient);
const toBeSigned = new Uint8Array([1, 2, 3, 4]);
const digest = createHash("sha256").update(toBeSigned).digest();

const r = new Array<number>(32).fill(0x11);
const s = new Array<number>(32).fill(0x22);
const derSignature = new Uint8Array([
  0x30,
  0x44,
  0x02,
  0x20,
  ...r,
  0x02,
  0x20,
  ...s,
]);

beforeEach(() => {
  kmsMock.reset();
});

describe("createKmsSigner", () => {
  it("asks KMS to sign the SHA-256 digest with ECDSA_SHA_256", async () => {
    kmsMock.on(SignCommand).resolves({ Signature: derSignature });

    await createKmsSigner(SIGNING_KEY_ARN)(toBeSigned);

    expect(kmsMock).toHaveReceivedCommandTimes(SignCommand, 1);
    expect(kmsMock).toHaveReceivedCommandWith(SignCommand, {
      KeyId: SIGNING_KEY_ARN,
      Message: digest,
      MessageType: "DIGEST",
      SigningAlgorithm: "ECDSA_SHA_256",
    });
  });

  it("returns the signature as raw r||s in a plain Uint8Array", async () => {
    kmsMock.on(SignCommand).resolves({ Signature: derSignature });

    const signature = await createKmsSigner(SIGNING_KEY_ARN)(toBeSigned);

    expect(signature).toStrictEqual(new Uint8Array([...r, ...s]));
    expect(Buffer.isBuffer(signature)).toBe(false);
  });

  it("fails when KMS returns no signature", async () => {
    kmsMock.on(SignCommand).resolves({});

    await expect(createKmsSigner(SIGNING_KEY_ARN)(toBeSigned)).rejects.toThrow(
      "KMS returned no signature",
    );
  });

  it("lets KMS errors propagate", async () => {
    const error = new Error("denied");
    error.name = "AccessDeniedException";
    kmsMock.on(SignCommand).rejects(error);

    await expect(createKmsSigner(SIGNING_KEY_ARN)(toBeSigned)).rejects.toBe(
      error,
    );
  });
});
