import { buildMdoc } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_BYTES,
  CREDENTIAL_TTL_SECONDS,
  DOC_TYPE,
  ISO_NAMESPACE,
  PORTRAIT_BYTES,
  STATUS_LIST_URI,
  validRequest,
} from "../test-helpers";
import { decodeMdoc } from "../verification";
import { toMdocInput } from "./toMdocInput";

const fakeSigner = () => Promise.resolve(new Uint8Array(randomBytes(64)));

describe("toMdocInput with the real mdoc builder", () => {
  it("produces input that the library builds into a decodable mdoc", async () => {
    const now = new Date();
    const { input } = toMdocInput(validRequest(), now);

    const mdoc = await buildMdoc(input, fakeSigner);
    const decoded = decodeMdoc(mdoc.asBytes());

    expect(Object.keys(decoded.elements)).toStrictEqual([
      ISO_NAMESPACE,
      DOC_TYPE,
    ]);
    expect(decoded.elements[ISO_NAMESPACE]).toStrictEqual({
      family_name: "Doe",
      given_name: "Jane",
      portrait: PORTRAIT_BYTES,
      birth_date: new Date("1990-06-15T00:00:00.000Z"),
      issue_date: new Date("2024-01-01T00:00:00.000Z"),
      expiry_date: new Date("2033-12-31T00:00:00.000Z"),
      issuing_country: "GB",
      document_number: "ABC123456",
    });
    expect(decoded.elements[DOC_TYPE]).toStrictEqual({
      type_of_fish: "Salmon",
      number_of_fishing_rods: 2,
    });
  });

  it("puts the doc type, status list and validity in the MSO", async () => {
    const now = new Date();
    const { input } = toMdocInput(validRequest(), now);

    const mdoc = await buildMdoc(input, fakeSigner);
    const { mso } = decodeMdoc(mdoc.asBytes());

    expect(mso["docType"]).toBe(DOC_TYPE);
    expect(mso["status"]).toStrictEqual({
      status_list: { idx: 123, uri: STATUS_LIST_URI },
    });
    const validity = mso["validityInfo"] as { validUntil: Date };
    const expectedSeconds =
      Math.floor(now.getTime() / 1000) + CREDENTIAL_TTL_SECONDS;
    expect(Math.floor(validity.validUntil.getTime() / 1000)).toBe(
      expectedSeconds,
    );
  });

  it("carries the signing certificate in the issuerAuth header", async () => {
    const { input } = toMdocInput(validRequest(), new Date());

    const mdoc = await buildMdoc(input, fakeSigner);

    expect(decodeMdoc(mdoc.asBytes()).x5chain).toStrictEqual(CERTIFICATE_BYTES);
  });
});
