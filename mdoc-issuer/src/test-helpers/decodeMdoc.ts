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

function asRecord(value: unknown): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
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
  while (
    current instanceof Tag &&
    current.tag === 24 &&
    current.contents instanceof Uint8Array
  ) {
    current = decode(current.contents);
  }
  return current;
}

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
  const x5chain = (unprotected as Map<number, Uint8Array>).get(33);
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
