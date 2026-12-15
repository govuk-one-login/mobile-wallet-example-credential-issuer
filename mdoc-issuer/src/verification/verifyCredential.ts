import { X509Certificate } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { SIMPLE_MDOC_DOC_TYPE, toMdocInput } from "../mapping";
import { verifyCoseSignature } from "./coseSignature";
import { decodeMdoc, type DecodedMdoc } from "./decodeMdoc";

function differencesFromRequest(mdoc: DecodedMdoc, request: unknown): string[] {
  const { input } = toMdocInput(request, new Date());
  const failures: string[] = [];

  for (const [nameSpace, elements] of input.nameSpaces) {
    for (const { elementIdentifier, elementValue } of elements) {
      if (
        !isDeepStrictEqual(
          mdoc.elements[nameSpace]?.[elementIdentifier],
          elementValue,
        )
      ) {
        failures.push(
          `${nameSpace} ${elementIdentifier} does not match the request`,
        );
      }
    }
  }
  if (
    !isDeepStrictEqual(mdoc.mso["status"], {
      status_list: input.statusList,
    })
  ) {
    failures.push("status list does not match the request");
  }
  if (!Buffer.from(mdoc.x5chain).equals(input.certificateChain[0])) {
    failures.push("certificate does not match the request");
  }
  return failures;
}

/**
 * Checks a credential and returns the failures found (empty when it is valid).
 * When the request that produced it is given, also checks it matches.
 */
export function verifyCredential(
  credential: string,
  request?: unknown,
): string[] {
  const mdoc = decodeMdoc(new Uint8Array(Buffer.from(credential, "base64url")));
  const failures: string[] = [];

  if (mdoc.mso["docType"] !== SIMPLE_MDOC_DOC_TYPE) {
    failures.push(`docType must be ${SIMPLE_MDOC_DOC_TYPE}`);
  }
  if (
    !verifyCoseSignature(
      mdoc.coseSign1,
      new X509Certificate(mdoc.x5chain).publicKey,
    )
  ) {
    failures.push("signature does not verify against the x5chain certificate");
  }
  if (request !== undefined) {
    failures.push(...differencesFromRequest(mdoc, request));
  }
  return failures;
}
