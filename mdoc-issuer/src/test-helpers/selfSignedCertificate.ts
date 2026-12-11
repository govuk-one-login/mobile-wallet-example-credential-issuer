import { sign, type KeyObject } from "node:crypto";

const OID_COMMON_NAME = [0x55, 0x04, 0x03];
const OID_ECDSA_WITH_SHA256 = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02];

function lengthBytes(length: number): number[] {
  if (length < 0x80) {
    return [length];
  }
  return length <= 0xff ? [0x81, length] : [0x82, length >> 8, length & 0xff];
}

function der(tag: number, ...content: Uint8Array[]): Uint8Array {
  const body = Buffer.concat(content);
  return new Uint8Array([tag, ...lengthBytes(body.length), ...body]);
}

const text = (value: string) => new Uint8Array(Buffer.from(value, "ascii"));
const oid = (bytes: number[]) => der(0x06, new Uint8Array(bytes));

function name(commonName: string): Uint8Array {
  return der(
    0x30,
    der(0x31, der(0x30, oid(OID_COMMON_NAME), der(0x0c, text(commonName)))),
  );
}

/** Builds a minimal self-signed X.509 certificate so tests need no committed key. */
export function createSelfSignedCertificate(
  privateKey: KeyObject,
  publicKey: KeyObject,
): Uint8Array {
  const signatureAlgorithm = der(0x30, oid(OID_ECDSA_WITH_SHA256));
  const subject = name("mdoc-issuer test signer");
  const tbsCertificate = der(
    0x30,
    der(0xa0, der(0x02, new Uint8Array([0x02]))),
    der(0x02, new Uint8Array([0x01])),
    signatureAlgorithm,
    subject,
    der(
      0x30,
      der(0x17, text("260101000000Z")),
      der(0x17, text("360101000000Z")),
    ),
    subject,
    new Uint8Array(publicKey.export({ type: "spki", format: "der" })),
  );
  const signature = sign("sha256", tbsCertificate, {
    key: privateKey,
    dsaEncoding: "der",
  });

  return der(
    0x30,
    tbsCertificate,
    signatureAlgorithm,
    der(0x03, new Uint8Array([0x00]), new Uint8Array(signature)),
  );
}
