import {
  MdocBuilderError,
  type SigningFunction,
} from "@govuk-one-login/mobile-wallet-mdoc-builder";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import {
  CERTIFICATE_BYTES,
  DOC_TYPE,
  SIGNING_KEY_ARN,
  createTestSigner,
  requestWith,
  validRequest,
} from "../test-helpers";
import { decodeMdoc, verifyCoseSignature } from "../verification";
import { createHandler } from "./handler";

const SENTINEL = "SENTINEL-value-that-must-not-be-logged";

let consoleError: MockInstance<typeof console.error>;
let consoleLog: MockInstance<typeof console.log>;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function loggedText(): string {
  return JSON.stringify([...consoleError.mock.calls, ...consoleLog.mock.calls]);
}

describe("handler", () => {
  describe("given a valid request", () => {
    it("returns a credential whose signature verifies", async () => {
      const { signer, publicKey } = createTestSigner();
      const createSigner = vi.fn<(keyArn: string) => SigningFunction>(
        () => signer,
      );
      const handler = createHandler({ now: () => new Date(), createSigner });

      const response = await handler(validRequest());

      if (!("credential" in response)) {
        throw new Error(
          `expected a credential, got ${JSON.stringify(response)}`,
        );
      }
      const decoded = decodeMdoc(
        new Uint8Array(Buffer.from(response.credential, "base64url")),
      );
      expect(decoded.mso["docType"]).toBe(DOC_TYPE);
      expect(decoded.x5chain).toStrictEqual(CERTIFICATE_BYTES);
      expect(verifyCoseSignature(decoded.coseSign1, publicKey)).toBe(true);
    });

    it("creates the signer for the key ARN in the request", async () => {
      const { signer } = createTestSigner();
      const createSigner = vi.fn<(keyArn: string) => SigningFunction>(
        () => signer,
      );
      const handler = createHandler({ now: () => new Date(), createSigner });

      await handler(validRequest());

      expect(createSigner).toHaveBeenCalledExactlyOnceWith(SIGNING_KEY_ARN);
    });

    it("does not log the request, the document or the credential", async () => {
      const { signer } = createTestSigner();
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => signer,
      });

      await handler(requestWith(["document", "family_name"], SENTINEL));

      expect(consoleError).not.toHaveBeenCalled();
      expect(loggedText()).not.toContain(SENTINEL);
    });
  });

  describe("given an invalid request", () => {
    it("returns the request error without creating a signer", async () => {
      const createSigner = vi.fn<(keyArn: string) => SigningFunction>();
      const handler = createHandler({ now: () => new Date(), createSigner });

      const response = await handler(
        requestWith(["document", "birth_date"], "31-02-2024"),
      );

      expect(response).toStrictEqual({
        error: {
          message:
            "document.birth_date must be a real date in dd-MM-yyyy format",
        },
      });
      expect(createSigner).not.toHaveBeenCalled();
    });

    it("returns the library violations without echoing input values", async () => {
      const { signer } = createTestSigner();
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => signer,
      });

      const response = await handler(
        requestWith(["document", "family_name"], `${SENTINEL}€`),
      );

      expect(response).toMatchObject({
        error: { message: "Credential input validation failed" },
      });
      expect(JSON.stringify(response)).toContain("violations");
      expect(JSON.stringify(response)).not.toContain(SENTINEL);
      expect(loggedText()).not.toContain(SENTINEL);
    });
  });

  describe("given a failure while building", () => {
    it("returns a generic error and logs only the error names when signing fails", async () => {
      const kmsError = new Error(`KMS said no ${SENTINEL}`);
      kmsError.name = "AccessDeniedException";
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => () => Promise.reject(kmsError),
      });

      const response = await handler(validRequest());

      expect(response).toStrictEqual({
        error: { message: "Credential could not be built" },
      });
      expect(JSON.parse(String(consoleError.mock.calls[0]?.[0]))).toStrictEqual(
        {
          message: "Credential build failed",
          errorName: "MdocBuilderError",
          causeName: "AccessDeniedException",
        },
      );
      expect(loggedText()).not.toContain(SENTINEL);
    });

    it("logs an error without a cause", async () => {
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => {
          throw new TypeError(`broken ${SENTINEL}`);
        },
      });

      const response = await handler(validRequest());

      expect(response).toStrictEqual({
        error: { message: "Credential could not be built" },
      });
      expect(JSON.parse(String(consoleError.mock.calls[0]?.[0]))).toStrictEqual(
        { message: "Credential build failed", errorName: "TypeError" },
      );
      expect(loggedText()).not.toContain(SENTINEL);
    });

    it("handles something other than an Error being thrown", async () => {
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw SENTINEL;
        },
      });

      const response = await handler(validRequest());

      expect(response).toStrictEqual({
        error: { message: "Credential could not be built" },
      });
      expect(JSON.parse(String(consoleError.mock.calls[0]?.[0]))).toStrictEqual(
        { message: "Credential build failed" },
      );
    });

    it("treats a library error without violations as a build failure", async () => {
      const handler = createHandler({
        now: () => new Date(),
        createSigner: () => () =>
          Promise.reject(
            new MdocBuilderError("Signing function threw an error"),
          ),
      });

      const response = await handler(validRequest());

      expect(response).toStrictEqual({
        error: { message: "Credential could not be built" },
      });
    });
  });
});
