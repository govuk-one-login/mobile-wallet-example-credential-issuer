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
import { InvalidRequestError } from "./invalidRequestError";
import { toMdocInput } from "./toMdocInput";

function violationsFor(request: unknown) {
  try {
    toMdocInput(request, FIXED_NOW);
  } catch (error) {
    if (error instanceof InvalidRequestError) {
      return error.violations;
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

    it("accepts the smallest and largest ttl", () => {
      expect(() =>
        toMdocInput(
          requestWith(["context", "credentialTtlSeconds"], 1),
          FIXED_NOW,
        ),
      ).not.toThrow();
      expect(() =>
        toMdocInput(
          requestWith(["context", "credentialTtlSeconds"], 315_360_000),
          FIXED_NOW,
        ),
      ).not.toThrow();
    });
  });

  describe("given an invalid request", () => {
    it.each([null, undefined, "text", 5, ["a"]])(
      "rejects %s as the request",
      (request) => {
        expect(violationsFor(request)).toStrictEqual([
          { field: "request", message: "must be an object" },
        ]);
      },
    );

    it("reports a missing document and context together", () => {
      expect(violationsFor({})).toStrictEqual([
        { field: "document", message: "must be an object" },
        { field: "context", message: "must be an object" },
      ]);
    });

    it("reports a missing document on its own", () => {
      expect(violationsFor(requestWith(["document"], undefined))).toStrictEqual(
        [{ field: "document", message: "must be an object" }],
      );
    });

    it("reports a missing context on its own", () => {
      expect(violationsFor(requestWith(["context"], undefined))).toStrictEqual([
        { field: "context", message: "must be an object" },
      ]);
    });

    it("reports a missing status list", () => {
      expect(
        violationsFor(requestWith(["context", "statusList"], undefined)),
      ).toStrictEqual([
        { field: "context.statusList", message: "must be an object" },
      ]);
    });

    it.each([
      "family_name",
      "given_name",
      "issuing_country",
      "document_number",
      "type_of_fish",
    ])("rejects a non string document.%s", (field) => {
      expect(violationsFor(requestWith(["document", field], 5))).toStrictEqual([
        { field: `document.${field}`, message: "must be a string" },
      ]);
    });

    it("rejects a portrait that is not base64", () => {
      expect(
        violationsFor(requestWith(["document", "portrait"], "not base64!")),
      ).toStrictEqual([
        {
          field: "document.portrait",
          message: "must be a base64 encoded value",
        },
      ]);
    });

    it.each(["birth_date", "issue_date", "expiry_date"])(
      "rejects an impossible document.%s",
      (field) => {
        expect(
          violationsFor(requestWith(["document", field], "31-02-2024")),
        ).toStrictEqual([
          {
            field: `document.${field}`,
            message: "must be a real date in dd-MM-yyyy format",
          },
        ]);
      },
    );

    it.each([
      ["a string", "2"],
      ["a fraction", 1.5],
      ["a value above the Java int range", 2_147_483_648],
      ["a value below the Java int range", -2_147_483_649],
    ])("rejects number_of_fishing_rods as %s", (_description, value) => {
      expect(
        violationsFor(
          requestWith(["document", "number_of_fishing_rods"], value),
        ),
      ).toStrictEqual([
        {
          field: "document.number_of_fishing_rods",
          message: "must be an integer between -2147483648 and 2147483647",
        },
      ]);
    });

    it.each(["org.iso.18013.5.1.mDL", 5, undefined])(
      "rejects %s as the doc type",
      (docType) => {
        expect(
          violationsFor(requestWith(["context", "docType"], docType)),
        ).toStrictEqual([
          {
            field: "context.docType",
            message: "must be the SIMPLE_MDOC document type",
          },
        ]);
      },
    );

    it.each(["deviceKey", "signingCertificate"])(
      "rejects context.%s that is not base64",
      (field) => {
        expect(
          violationsFor(requestWith(["context", field], "not base64!")),
        ).toStrictEqual([
          {
            field: `context.${field}`,
            message: "must be a base64 encoded value",
          },
        ]);
      },
    );

    it("rejects a non string signing key ARN", () => {
      expect(
        violationsFor(requestWith(["context", "signingKeyArn"], 5)),
      ).toStrictEqual([
        { field: "context.signingKeyArn", message: "must be a string" },
      ]);
    });

    it.each([
      ["a string", "1"],
      ["a negative index", -1],
      ["an index above uint32", 4_294_967_296],
    ])("rejects a status list idx that is %s", (_description, value) => {
      expect(
        violationsFor(requestWith(["context", "statusList", "idx"], value)),
      ).toStrictEqual([
        {
          field: "context.statusList.idx",
          message: "must be an integer between 0 and 4294967295",
        },
      ]);
    });

    it("rejects a non string status list uri", () => {
      expect(
        violationsFor(requestWith(["context", "statusList", "uri"], 5)),
      ).toStrictEqual([
        { field: "context.statusList.uri", message: "must be a string" },
      ]);
    });

    it.each([
      ["zero", 0],
      ["a fraction", 1.5],
      ["a string", "10"],
      ["more than ten years", 315_360_001],
    ])("rejects a credential ttl of %s", (_description, value) => {
      expect(
        violationsFor(requestWith(["context", "credentialTtlSeconds"], value)),
      ).toStrictEqual([
        {
          field: "context.credentialTtlSeconds",
          message: "must be an integer between 1 and 315360000",
        },
      ]);
    });

    it("reports every violation in one error", () => {
      const request = requestWith(["document", "family_name"], 5);
      (request["context"] as Record<string, unknown>)["deviceKey"] = "!";

      expect(
        violationsFor(request).map((violation) => violation.field),
      ).toStrictEqual(["document.family_name", "context.deviceKey"]);
    });

    it("never echoes request values in the violations", () => {
      const sentinel = "SENTINEL-value-that-must-not-be-echoed";
      const request = validRequest();
      const document = request["document"] as Record<string, unknown>;
      const context = request["context"] as Record<string, unknown>;
      document["portrait"] = sentinel;
      document["birth_date"] = sentinel;
      document["number_of_fishing_rods"] = sentinel;
      context["docType"] = sentinel;
      context["deviceKey"] = sentinel;
      context["signingCertificate"] = sentinel;
      context["credentialTtlSeconds"] = sentinel;

      const violations = violationsFor(request);

      expect(violations.length).toBeGreaterThanOrEqual(7);
      expect(JSON.stringify(violations)).not.toContain(sentinel);
    });
  });
});
