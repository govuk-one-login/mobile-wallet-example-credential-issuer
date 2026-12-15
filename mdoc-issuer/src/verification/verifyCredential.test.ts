import {
  buildMdoc,
  type MdocBuilderInput,
} from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { toMdocInput } from "../mapping";
import {
  CERTIFICATE_BASE64,
  DOC_TYPE,
  ISO_NAMESPACE,
  createTestSigner,
  requestWith,
  validRequest,
  type Json,
} from "../test-helpers";
import { verifyCredential } from "./verifyCredential";

async function credentialFor(
  request: Json = validRequest(),
  {
    signer = createTestSigner().signer,
    adjust = (input: MdocBuilderInput) => input,
  } = {},
): Promise<string> {
  const { input } = toMdocInput(request, new Date());
  const mdoc = await buildMdoc(adjust(input), signer);
  return mdoc.asBase64Url();
}

describe("verifyCredential", () => {
  it("reports no failures for a valid credential", async () => {
    expect(verifyCredential(await credentialFor())).toStrictEqual([]);
  });

  it("reports no failures when the credential matches the request", async () => {
    expect(
      verifyCredential(await credentialFor(), validRequest()),
    ).toStrictEqual([]);
  });

  it("reports a doc type that is not SIMPLE_MDOC", async () => {
    const credential = await credentialFor(validRequest(), {
      adjust: (input) => ({ ...input, documentType: "org.iso.18013.5.1.mDL" }),
    });

    expect(verifyCredential(credential)).toStrictEqual([
      `docType must be ${DOC_TYPE}`,
    ]);
  });

  it("reports a signature that does not verify against the certificate", async () => {
    const otherKeyPair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const credential = await credentialFor(validRequest(), {
      signer: createTestSigner(otherKeyPair).signer,
    });

    expect(verifyCredential(credential)).toStrictEqual([
      "signature does not verify against the x5chain certificate",
    ]);
  });

  it("reports an element value that differs from the request", async () => {
    const credential = await credentialFor();

    expect(
      verifyCredential(
        credential,
        requestWith(["document", "family_name"], "Other"),
      ),
    ).toStrictEqual([
      `${ISO_NAMESPACE} family_name does not match the request`,
    ]);
  });

  it("reports elements that are missing from the credential", async () => {
    const credential = await credentialFor(validRequest(), {
      adjust: (input) => {
        input.nameSpaces.delete(DOC_TYPE);
        return input;
      },
    });

    expect(verifyCredential(credential, validRequest())).toStrictEqual([
      `${DOC_TYPE} type_of_fish does not match the request`,
      `${DOC_TYPE} number_of_fishing_rods does not match the request`,
    ]);
  });

  it("reports a status list that differs from the request", async () => {
    const credential = await credentialFor();

    expect(
      verifyCredential(
        credential,
        requestWith(["context", "statusList", "idx"], 999),
      ),
    ).toStrictEqual(["status list does not match the request"]);
  });

  it("reports a certificate that differs from the request", async () => {
    const credential = await credentialFor();
    const otherCertificate = Buffer.from(CERTIFICATE_BASE64, "base64");
    const last = otherCertificate.length - 1;
    otherCertificate.writeUInt8(otherCertificate.readUInt8(last) ^ 0x01, last);

    expect(
      verifyCredential(
        credential,
        requestWith(
          ["context", "signingCertificate"],
          otherCertificate.toString("base64"),
        ),
      ),
    ).toStrictEqual(["certificate does not match the request"]);
  });
});
