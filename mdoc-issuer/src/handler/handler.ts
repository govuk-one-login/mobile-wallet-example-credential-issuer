import {
  buildMdoc,
  MdocBuilderError,
  type SigningFunction,
  type ValidationError,
} from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { InvalidRequestError, toMdocInput } from "../mapping";

export interface HandlerDependencies {
  now: () => Date;
  createSigner: (keyArn: string) => SigningFunction;
}

export type HandlerResponse =
  | { credential: string }
  | { error: { message: string; violations?: ValidationError[] } };

function nameOf(value: unknown): string | undefined {
  return value instanceof Error ? value.name : undefined;
}

function toErrorResponse(error: unknown): HandlerResponse {
  if (error instanceof InvalidRequestError) {
    return { error: { message: error.message } };
  }
  if (error instanceof MdocBuilderError && error.violations !== undefined) {
    return {
      error: {
        message: "Credential input validation failed",
        violations: error.violations,
      },
    };
  }
  return { error: { message: "Credential could not be built" } };
}

export function createHandler({ now, createSigner }: HandlerDependencies) {
  return async (event: unknown): Promise<HandlerResponse> => {
    // Trace line: only the document number and doc type, never other document data.
    const request = event as {
      document?: { document_number?: unknown };
      context?: { docType?: unknown };
    } | null;
    console.log(
      JSON.stringify({
        message: "Credential build requested",
        documentNumber: request?.document?.document_number,
        docType: request?.context?.docType,
      }),
    );
    try {
      const { input, signingKeyArn } = toMdocInput(event, now());
      const mdoc = await buildMdoc(input, createSigner(signingKeyArn));
      return { credential: mdoc.asBase64Url() };
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "Credential build failed",
          errorName: nameOf(error),
          causeName: nameOf(error instanceof Error ? error.cause : undefined),
        }),
      );
      return toErrorResponse(error);
    }
  };
}
