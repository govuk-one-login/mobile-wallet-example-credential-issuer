import { buildMdoc } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { encode, Tag } from "cbor2";
import { describe, expect, it } from "vitest";
import { toMdocInput } from "../mapping";
import {
  CERTIFICATE_BYTES,
  DOC_TYPE,
  ISO_NAMESPACE,
  PORTRAIT_BYTES,
  createTestSigner,
  validRequest,
} from "../test-helpers";
import { decodeMdoc } from "./decodeMdoc";

const emptyBytes = new Uint8Array();
const validIssuerAuth = [
  emptyBytes,
  new Map([[33, new Uint8Array([1])]]),
  emptyBytes,
  emptyBytes,
];

describe("decodeMdoc", () => {
  it("decodes the elements, MSO, certificate and COSE_Sign1 parts", async () => {
    const { input } = toMdocInput(validRequest(), new Date());
    const mdoc = await buildMdoc(input, createTestSigner().signer);

    const decoded = decodeMdoc(mdoc.asBytes());

    expect(Object.keys(decoded.elements)).toStrictEqual([
      ISO_NAMESPACE,
      DOC_TYPE,
    ]);
    expect(decoded.elements[ISO_NAMESPACE]?.["portrait"]).toStrictEqual(
      PORTRAIT_BYTES,
    );
    expect(decoded.mso["docType"]).toBe(DOC_TYPE);
    expect(decoded.x5chain).toStrictEqual(CERTIFICATE_BYTES);
    expect(decoded.coseSign1.signature).toHaveLength(64);
  });

  it.each([
    ["the credential is not a map", encode([1]), "expected a CBOR map"],
    [
      "the namespaces are not a map",
      encode({ nameSpaces: 5, issuerAuth: validIssuerAuth }),
      "expected a CBOR map",
    ],
    [
      "a namespace is not an array",
      encode({ nameSpaces: { ns: 5 }, issuerAuth: validIssuerAuth }),
      "expected a CBOR array",
    ],
    [
      "an element is not embedded CBOR",
      encode({ nameSpaces: { ns: [5] }, issuerAuth: validIssuerAuth }),
      "expected a CBOR map",
    ],
    [
      "an element has a tag other than 24",
      encode({
        nameSpaces: { ns: [new Tag(1000, 1)] },
        issuerAuth: validIssuerAuth,
      }),
      "expected a CBOR map",
    ],
    [
      "issuerAuth is not an array",
      encode({ nameSpaces: {}, issuerAuth: 5 }),
      "expected a CBOR array",
    ],
    [
      "the unprotected header is not a map",
      encode({
        nameSpaces: {},
        issuerAuth: [emptyBytes, { 33: 1 }, emptyBytes, emptyBytes],
      }),
      "x5chain missing from issuerAuth",
    ],
    [
      "the unprotected header has no x5chain",
      encode({
        nameSpaces: {},
        issuerAuth: [emptyBytes, new Map(), emptyBytes, emptyBytes],
      }),
      "x5chain missing from issuerAuth",
    ],
    [
      "the payload is not bytes",
      encode({
        nameSpaces: {},
        issuerAuth: [emptyBytes, new Map([[33, emptyBytes]]), 5, emptyBytes],
      }),
      "expected CBOR bytes",
    ],
  ])("rejects a credential when %s", (_description, bytes, message) => {
    expect(() => decodeMdoc(bytes)).toThrow(message);
  });
});
