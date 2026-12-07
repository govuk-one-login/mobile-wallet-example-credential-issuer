import { decode, Tag } from "cbor2";

type Json = Record<string, unknown>;

export interface CoseSign1 {
  protectedHeader: Uint8Array;
  payload: Uint8Array;
  signature: Uint8Array;
}

export interface DecodedMdoc {
  elements: Record<string, Record<string, unknown>>;
  mso: Json;
  x5chain: Uint8Array;
  coseSign1: CoseSign1;
}

const X5CHAIN_HEADER = 33;

function asRecord(value: unknown): Json {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    value instanceof Tag
  ) {
    throw new Error("expected a CBOR map");
  }
  return value as Json;
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("expected a CBOR array");
  }
  return value as unknown[];
}

function asBytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new Error("expected CBOR bytes");
  }
  return value;
}

function unwrapEmbeddedCbor(value: unknown): unknown {
  let current = value;
  while (current instanceof Tag && current.tag === 24) {
    current = decode(asBytes(current.contents));
  }
  return current;
}

/** Decodes an IssuerSigned mdoc for verification and tests. Does not verify it. */
export function decodeMdoc(bytes: Uint8Array): DecodedMdoc {
  const issuerSigned = asRecord(decode(bytes));
  const nameSpaces = asRecord(issuerSigned["nameSpaces"]);
  const elements: DecodedMdoc["elements"] = {};

  for (const [nameSpace, items] of Object.entries(nameSpaces)) {
    const decodedItems: Json = {};
    for (const item of asArray(items)) {
      const issuerSignedItem = asRecord(unwrapEmbeddedCbor(item));
      decodedItems[String(issuerSignedItem["elementIdentifier"])] =
        issuerSignedItem["elementValue"];
    }
    elements[nameSpace] = decodedItems;
  }

  const [protectedHeader, unprotected, payload, signature] = asArray(
    issuerSigned["issuerAuth"],
  );
  const x5chain =
    unprotected instanceof Map
      ? (unprotected.get(X5CHAIN_HEADER) as Uint8Array | undefined)
      : undefined;
  if (x5chain === undefined) {
    throw new Error("x5chain missing from issuerAuth");
  }

  return {
    elements,
    mso: asRecord(unwrapEmbeddedCbor(decode(asBytes(payload)))),
    x5chain,
    coseSign1: {
      protectedHeader: asBytes(protectedHeader),
      payload: asBytes(payload),
      signature: asBytes(signature),
    },
  };
}
