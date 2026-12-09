import { DateFormat } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_BYTES,
  DEVICE_KEY_BYTES,
  DOC_TYPE,
  FIXED_NOW,
  ISO_NAMESPACE,
  PORTRAIT_BYTES,
  SIGNING_KEY_ARN,
  STATUS_LIST_URI,
  requestWith,
  validRequest,
} from "../test-helpers";
import { InvalidRequestError, toMdocInput } from "./toMdocInput";

function messageFor(request: unknown): string {
  try {
    toMdocInput(request, FIXED_NOW);
  } catch (error) {
    if (error instanceof InvalidRequestError) {
      return error.message;
    }
    throw error;
  }
  throw new Error("expected the request to be rejected");
}

describe("toMdocInput", () => {
  describe("given a valid request", () => {
    it("uses the SIMPLE_MDOC doc type as the document type", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.documentType).toBe(DOC_TYPE);
    });

    it("adds the ISO namespace before the SIMPLE_MDOC namespace", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect([...input.nameSpaces.keys()]).toStrictEqual([
        ISO_NAMESPACE,
        DOC_TYPE,
      ]);
    });

    it("maps the ISO elements in the order the Java builder uses", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.nameSpaces.get(ISO_NAMESPACE)).toStrictEqual([
        { elementIdentifier: "family_name", elementValue: "Doe" },
        { elementIdentifier: "given_name", elementValue: "Jane" },
        { elementIdentifier: "portrait", elementValue: PORTRAIT_BYTES },
        {
          elementIdentifier: "birth_date",
          elementValue: new Date("1990-06-15T00:00:00.000Z"),
          dateFormat: DateFormat.FullDate,
        },
        {
          elementIdentifier: "issue_date",
          elementValue: new Date("2024-01-01T00:00:00.000Z"),
          dateFormat: DateFormat.FullDate,
        },
        {
          elementIdentifier: "expiry_date",
          elementValue: new Date("2033-12-31T00:00:00.000Z"),
          dateFormat: DateFormat.FullDate,
        },
        { elementIdentifier: "issuing_country", elementValue: "GB" },
        { elementIdentifier: "document_number", elementValue: "ABC123456" },
      ]);
    });

    it("maps the SIMPLE_MDOC elements", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.nameSpaces.get(DOC_TYPE)).toStrictEqual([
        { elementIdentifier: "type_of_fish", elementValue: "Salmon" },
        { elementIdentifier: "number_of_fishing_rods", elementValue: 2 },
      ]);
    });

    it("converts a numeric string number_of_fishing_rods to an integer", () => {
      const { input } = toMdocInput(
        requestWith(["document", "number_of_fishing_rods"], "2"),
        FIXED_NOW,
      );

      expect(input.nameSpaces.get(DOC_TYPE)).toContainEqual({
        elementIdentifier: "number_of_fishing_rods",
        elementValue: 2,
      });
    });

    it("decodes the device key and the signing certificate", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.deviceKey).toStrictEqual(DEVICE_KEY_BYTES);
      expect(input.certificateChain).toStrictEqual([CERTIFICATE_BYTES]);
    });

    it("passes the status list through", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.statusList).toStrictEqual({
        idx: 123,
        uri: STATUS_LIST_URI,
      });
    });

    it("sets validUntil to the clock plus the credential ttl", () => {
      const { input } = toMdocInput(validRequest(), FIXED_NOW);

      expect(input.credentialValidity).toStrictEqual({
        validUntil: new Date("2027-01-06T10:00:00.000Z"),
      });
    });

    it("returns the signing key ARN for the signer", () => {
      const { signingKeyArn } = toMdocInput(validRequest(), FIXED_NOW);

      expect(signingKeyArn).toBe(SIGNING_KEY_ARN);
    });
  });

  describe("given an invalid request", () => {
    it.each([null, undefined, "text", 5, ["a"]])(
      "rejects %s as the request",
      (request) => {
        expect(messageFor(request)).toBe("request must be an object");
      },
    );

    it.each([
      ["document", ["document"]],
      ["context", ["context"]],
      ["context.statusList", ["context", "statusList"]],
    ] as const)("rejects a missing %s", (field, path) => {
      expect(messageFor(requestWith(path, undefined))).toBe(
        `${field} must be an object`,
      );
    });

    it.each(["birth_date", "issue_date", "expiry_date"])(
      "rejects an impossible document.%s",
      (field) => {
        expect(messageFor(requestWith(["document", field], "31-02-2024"))).toBe(
          `document.${field} must be a real date in dd-MM-yyyy format`,
        );
      },
    );

    it.each(["abc", "2.5", "", 2.5, null, undefined])(
      "rejects a non-integer number_of_fishing_rods (%s)",
      (value) => {
        expect(
          messageFor(
            requestWith(["document", "number_of_fishing_rods"], value),
          ),
        ).toBe("document.number_of_fishing_rods must be an integer");
      },
    );

    it("rejects a doc type other than SIMPLE_MDOC", () => {
      expect(
        messageFor(
          requestWith(["context", "docType"], "org.iso.18013.5.1.mDL"),
        ),
      ).toBe("context.docType must be the SIMPLE_MDOC document type");
    });

    it("is an Error named InvalidRequestError", () => {
      const error = new InvalidRequestError("document must be an object");

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe("InvalidRequestError");
    });

    it("never echoes request values in the message", () => {
      const sentinel = "SENTINEL-value-that-must-not-be-echoed";

      expect(
        messageFor(requestWith(["document", "birth_date"], sentinel)),
      ).not.toContain(sentinel);
      expect(
        messageFor(requestWith(["context", "docType"], sentinel)),
      ).not.toContain(sentinel);
    });
  });
});
