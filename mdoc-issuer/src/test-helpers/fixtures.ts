import { generateKeyPairSync } from "node:crypto";
import { createSelfSignedCertificate } from "./selfSignedCertificate";

export const DOC_TYPE =
  "uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1";
export const ISO_NAMESPACE = "org.iso.18013.5.1";
export const SIGNING_KEY_ARN =
  "arn:aws:kms:eu-west-2:000000000000:key/1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4";
export const STATUS_LIST_URI = "https://status-list.example/statuslists/abc";
export const CREDENTIAL_TTL_SECONDS = 2_592_000;
export const FIXED_NOW = new Date("2026-12-07T10:00:00.000Z");

export const PORTRAIT_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03,
]);

export const DEVICE_KEY_BYTES = new Uint8Array(
  generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
    type: "spki",
    format: "der",
  }),
);

/** The key pair behind CERTIFICATE_BYTES, generated per test run. */
export const TEST_SIGNING_KEY_PAIR = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});

export const CERTIFICATE_BYTES = createSelfSignedCertificate(
  TEST_SIGNING_KEY_PAIR.privateKey,
  TEST_SIGNING_KEY_PAIR.publicKey,
);
export const CERTIFICATE_BASE64 =
  Buffer.from(CERTIFICATE_BYTES).toString("base64");

export type Json = Record<string, unknown>;

export function validRequest(): Json {
  return {
    document: {
      family_name: "Doe",
      given_name: "Jane",
      portrait: Buffer.from(PORTRAIT_BYTES).toString("base64"),
      birth_date: "15-06-1990",
      issue_date: "01-01-2024",
      expiry_date: "31-12-2033",
      issuing_country: "GB",
      document_number: "ABC123456",
      type_of_fish: "Salmon",
      number_of_fishing_rods: 2,
    },
    context: {
      docType: DOC_TYPE,
      deviceKey: Buffer.from(DEVICE_KEY_BYTES).toString("base64"),
      signingCertificate: CERTIFICATE_BASE64,
      signingKeyArn: SIGNING_KEY_ARN,
      statusList: { idx: 123, uri: STATUS_LIST_URI },
      credentialTtlSeconds: CREDENTIAL_TTL_SECONDS,
    },
  };
}

export function requestWith(
  path: readonly [string, ...string[]],
  value: unknown,
): Json {
  const request = validRequest();
  const keys = [...path];
  const last = keys.pop() ?? "";
  let target: Json = request;
  for (const key of keys) {
    target = target[key] as Json;
  }
  target[last] = value;
  return request;
}
