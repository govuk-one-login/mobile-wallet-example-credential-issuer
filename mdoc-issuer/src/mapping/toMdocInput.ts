import {
  DateFormat,
  type DataElement,
  type MdocBuilderInput,
} from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { ISO_NAMESPACE, SIMPLE_MDOC_DOC_TYPE } from "./constants";
import { parseDdMmYyyy } from "./dates";

export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequestError";
  }
}

export interface MdocIssuerRequest {
  document: {
    family_name: string;
    given_name: string;
    portrait: string;
    birth_date: string;
    issue_date: string;
    expiry_date: string;
    issuing_country: string;
    document_number: string;
    type_of_fish: string;
    number_of_fishing_rods: number;
  };
  context: {
    docType: string;
    deviceKey: string;
    signingCertificate: string;
    signingKeyArn: string;
    statusList: { idx: number; uri: string };
    credentialTtlSeconds: number;
  };
}

export interface MappedRequest {
  input: MdocBuilderInput;
  signingKeyArn: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRequest(request: unknown): asserts request is MdocIssuerRequest {
  if (!isObject(request)) {
    throw new InvalidRequestError("request must be an object");
  }
  const { document, context } = request;
  if (!isObject(document)) {
    throw new InvalidRequestError("document must be an object");
  }
  if (!isObject(context)) {
    throw new InvalidRequestError("context must be an object");
  }
  if (!isObject(context["statusList"])) {
    throw new InvalidRequestError("context.statusList must be an object");
  }
}

function bytes(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, "base64"));
}

function dateElement(
  document: MdocIssuerRequest["document"],
  field: "birth_date" | "issue_date" | "expiry_date",
): DataElement {
  const date = parseDdMmYyyy(document[field]);
  if (date === undefined) {
    throw new InvalidRequestError(
      `document.${field} must be a real date in dd-MM-yyyy format`,
    );
  }
  return {
    elementIdentifier: field,
    elementValue: date,
    dateFormat: DateFormat.FullDate,
  };
}

/**
 * The document builder stores form values as strings (e.g. "2"), and the Java CRI
 * forwards the stored document untouched. Accept an integer or an integer string
 * and always hand the library a number so it is encoded as a CBOR integer.
 */
function integerElement(
  document: MdocIssuerRequest["document"],
  field: "number_of_fishing_rods",
): number {
  const raw: unknown = document[field];
  const value =
    typeof raw === "string" && /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new InvalidRequestError(`document.${field} must be an integer`);
  }
  return value;
}

export function toMdocInput(request: unknown, now: Date): MappedRequest {
  assertRequest(request);
  const { document, context } = request;

  if (context.docType !== SIMPLE_MDOC_DOC_TYPE) {
    throw new InvalidRequestError(
      "context.docType must be the SIMPLE_MDOC document type",
    );
  }

  return {
    input: {
      documentType: SIMPLE_MDOC_DOC_TYPE,
      nameSpaces: new Map([
        [
          ISO_NAMESPACE,
          [
            {
              elementIdentifier: "family_name",
              elementValue: document.family_name,
            },
            {
              elementIdentifier: "given_name",
              elementValue: document.given_name,
            },
            {
              elementIdentifier: "portrait",
              elementValue: bytes(document.portrait),
            },
            dateElement(document, "birth_date"),
            dateElement(document, "issue_date"),
            dateElement(document, "expiry_date"),
            {
              elementIdentifier: "issuing_country",
              elementValue: document.issuing_country,
            },
            {
              elementIdentifier: "document_number",
              elementValue: document.document_number,
            },
          ],
        ],
        [
          SIMPLE_MDOC_DOC_TYPE,
          [
            {
              elementIdentifier: "type_of_fish",
              elementValue: document.type_of_fish,
            },
            {
              elementIdentifier: "number_of_fishing_rods",
              elementValue: integerElement(document, "number_of_fishing_rods"),
            },
          ],
        ],
      ]),
      deviceKey: bytes(context.deviceKey),
      credentialValidity: {
        validUntil: new Date(
          now.getTime() + context.credentialTtlSeconds * 1000,
        ),
      },
      statusList: {
        idx: context.statusList.idx,
        uri: context.statusList.uri,
      },
      certificateChain: [bytes(context.signingCertificate)],
    },
    signingKeyArn: context.signingKeyArn,
  };
}
