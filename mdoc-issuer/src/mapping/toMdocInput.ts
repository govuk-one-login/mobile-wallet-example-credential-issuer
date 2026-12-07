import {
  DateFormat,
  type DataElement,
  type MdocBuilderInput,
  type ValidationError,
} from "@govuk-one-login/mobile-wallet-mdoc-builder";
import {
  CREDENTIAL_TTL_SECONDS_RANGE,
  ISO_NAMESPACE,
  JAVA_INT_RANGE,
  SIMPLE_MDOC_DOC_TYPE,
  UINT32_RANGE,
} from "./constants";
import { InvalidRequestError } from "./invalidRequestError";
import {
  asRecord,
  readBase64,
  readDate,
  readInteger,
  readRecord,
  readString,
} from "./readers";

export interface MappedRequest {
  input: MdocBuilderInput;
  signingKeyArn: string;
}

function dateElement(
  elementIdentifier: string,
  elementValue: Date,
): DataElement {
  return { elementIdentifier, elementValue, dateFormat: DateFormat.FullDate };
}

export function toMdocInput(request: unknown, now: Date): MappedRequest {
  const root = asRecord(request);
  if (root === undefined) {
    throw new InvalidRequestError([
      { field: "request", message: "must be an object" },
    ]);
  }

  const violations: ValidationError[] = [];
  const document = readRecord(root, "document", "", violations);
  const context = readRecord(root, "context", "", violations);
  const statusList =
    context === undefined
      ? undefined
      : readRecord(context, "statusList", "context", violations);
  if (
    document === undefined ||
    context === undefined ||
    statusList === undefined
  ) {
    throw new InvalidRequestError(violations);
  }

  const nameSpaces: MdocBuilderInput["nameSpaces"] = new Map([
    [
      ISO_NAMESPACE,
      [
        {
          elementIdentifier: "family_name",
          elementValue: readString(
            document,
            "family_name",
            "document",
            violations,
          ),
        },
        {
          elementIdentifier: "given_name",
          elementValue: readString(
            document,
            "given_name",
            "document",
            violations,
          ),
        },
        {
          elementIdentifier: "portrait",
          elementValue: readBase64(
            document,
            "portrait",
            "document",
            violations,
          ),
        },
        dateElement(
          "birth_date",
          readDate(document, "birth_date", "document", violations),
        ),
        dateElement(
          "issue_date",
          readDate(document, "issue_date", "document", violations),
        ),
        dateElement(
          "expiry_date",
          readDate(document, "expiry_date", "document", violations),
        ),
        {
          elementIdentifier: "issuing_country",
          elementValue: readString(
            document,
            "issuing_country",
            "document",
            violations,
          ),
        },
        {
          elementIdentifier: "document_number",
          elementValue: readString(
            document,
            "document_number",
            "document",
            violations,
          ),
        },
      ],
    ],
    [
      SIMPLE_MDOC_DOC_TYPE,
      [
        {
          elementIdentifier: "type_of_fish",
          elementValue: readString(
            document,
            "type_of_fish",
            "document",
            violations,
          ),
        },
        {
          elementIdentifier: "number_of_fishing_rods",
          elementValue: readInteger(
            document,
            "number_of_fishing_rods",
            "document",
            violations,
            JAVA_INT_RANGE.min,
            JAVA_INT_RANGE.max,
          ),
        },
      ],
    ],
  ]);

  if (context["docType"] !== SIMPLE_MDOC_DOC_TYPE) {
    violations.push({
      field: "context.docType",
      message: "must be the SIMPLE_MDOC document type",
    });
  }
  const deviceKey = readBase64(context, "deviceKey", "context", violations);
  const signingCertificate = readBase64(
    context,
    "signingCertificate",
    "context",
    violations,
  );
  const signingKeyArn = readString(
    context,
    "signingKeyArn",
    "context",
    violations,
  );
  const idx = readInteger(
    statusList,
    "idx",
    "context.statusList",
    violations,
    UINT32_RANGE.min,
    UINT32_RANGE.max,
  );
  const uri = readString(statusList, "uri", "context.statusList", violations);
  const credentialTtlSeconds = readInteger(
    context,
    "credentialTtlSeconds",
    "context",
    violations,
    CREDENTIAL_TTL_SECONDS_RANGE.min,
    CREDENTIAL_TTL_SECONDS_RANGE.max,
  );

  if (violations.length > 0) {
    throw new InvalidRequestError(violations);
  }

  return {
    input: {
      documentType: SIMPLE_MDOC_DOC_TYPE,
      nameSpaces,
      deviceKey,
      credentialValidity: {
        validUntil: new Date(now.getTime() + credentialTtlSeconds * 1000),
      },
      statusList: { idx, uri },
      certificateChain: [signingCertificate],
    },
    signingKeyArn,
  };
}
