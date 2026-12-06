# 07 Testing strategy

Status: Reviewed (Task 11, ready for sign-off). Written in Task 8, decisions applied: D21. Inputs: D8, D14, D16, D17, D18, D19, D20, D21; `02-architecture.md`; `03-lambda-contract.md`; `05-cicd-and-tooling.md`; `12-local-library-install.md`.
Depends on checklist results: no for sections 1 to 7. Section 8 (deployed smoke checks) depends on the AWS checks in `09`.

## 1. Principles

- The Lambda follows the mdoc builder library's test conventions (D16): TDD, Vitest with v8 coverage, co-located `<file>.test.ts`, `<file>.encoding.test.ts` where the real library is used, coverage threshold 100% for lines, functions, branches and statements (D17), no `--no-verify`. Tests in `tests/` cover the handler and the contract, not single functions.
- Java tests follow the existing CRI conventions (JUnit 5 with Mockito, as `CredentialHandlerFactoryTest` and `CredentialServiceTest`). Spotless and Gradle `build` stay the gates.
- Tests do not assert bytes that contain randomness (salts, digest IDs, signature) and do not compare against the Java builder byte for byte (D8 dropped byte matching). They assert structure and verify digests and signature by decoding the output.
- No test uses real personal data. Fixtures are the abridged example values from `03` section 8 and the existing mock documents.
- No test runs against AWS in CI. AWS is touched only by the manual smoke checks in section 8.

## 2. Test pyramid

| Layer | Where | Tool | What it proves | Runs in |
|---|---|---|---|---|
| L1 Lambda unit tests | `mdoc-issuer/src/**/*.test.ts` | Vitest | Each module on its own: request parsing, date parsing, Base64 checks, mapping to `MdocBuilderInput`, DER to `r\|\|s` conversion, error classification, response building, log redaction | PR checks, pre-push (D17) |
| L2 Lambda handler tests | `mdoc-issuer/tests/` | Vitest, `aws-sdk-client-mock` and `aws-sdk-client-mock-vitest` for the KMS client, the real library | The whole handler from request JSON to response JSON, with KMS replaced by a software signer. The credential is decoded and verified (section 4) | PR checks |
| L3 Contract tests, Lambda side | `mdoc-issuer/tests/contract/` | Vitest, Ajv | The example requests and responses validate against the schemas. Version mismatch, unknown fields and size limits behave as `03` says. A sentinel value test shows no request value reaches the response or the logs | PR checks |
| L4 Java unit tests | `example-credential-issuer/src/test/java/...` | JUnit 5, Mockito | Flag handling, handler selection, the Lambda client (request building, retry and error mapping), startup validation | PR checks (Gradle `build`) |
| L5 Contract tests, Java side | Java test reading `../mdoc-issuer/schema/` | JUnit 5 and a JSON Schema validator | The request the Java client produces validates against the Lambda's schema | PR checks, and whenever `mdoc-issuer/schema/**` changes (`05` 5.3) |
| L6 Template and invariant checks | `mdoc-issuer/template.yaml`, CRI and DSC templates | `sam validate`, `sam build` (SAM CLI 1.174.1), Checkov, a script for invariants N1 to N5 (optional) | The templates are valid on `nodejs26.x`, security checks pass, names agree | PR checks (`05` 6.1) |
| L7 Bundle test (optional) | `mdoc-issuer/tests/bundle/` | esbuild plus Vitest | The esbuild bundle that SAM builds loads and handles a request (catches bundling-only problems) | PR checks if built |
| L8 Structural equivalence with Java (optional, low priority, D8) | Shared fixtures plus one Java test and one Lambda test | JUnit 5, Vitest | The same document yields the same structure from both builders after normalisation | PR checks if built |
| L9 Existing Java integration tests | `example-credential-issuer/integration-tests` | Docker Compose and the test harness | The CRI still works with the flag off. They do not cover `SIMPLE_MDOC` (section 6) | PR checks and push to main |
| L10 Deployed smoke checks | Dev, build, staging, integration | Manual, plus CloudTrail and logs | The real grants, endpoints, key and certificate work, and the wallet accepts the credential | Rollout (section 8) |
| L11 Local run with the flag on | Developer machine | The local Lambda server (`npm run local`), local-kms, `./gradlew run` | The whole path CRI to Lambda to KMS works on a laptop, including the retry path with fault switches (section 7) | Manual, on demand |

Most coverage sits in L1 to L5. L6 is fast and mechanical. L8 to L10 are few and targeted.

## 3. Lambda unit tests (L1)

One test file per module, with the module list set by the implementation phase. Required cases:

| Area | Cases |
|---|---|
| Request parsing | Missing, non-integer and unsupported `schemaVersion` give `SCHEMA_VERSION_UNSUPPORTED` before any other check (`03` section 3). Each required field missing, wrong type, too long, extra property |
| Dates | Valid `dd-MM-yyyy`. `31-02-2024`, `00-01-2024`, `15-13-2024`, `1-1-2024`, empty, and a leap day (`29-02-2024`, `29-02-2023`). The `Date` is UTC midnight and the library tags it 1004 |
| Base64 | Valid with and without padding rules from the schema pattern. Invalid alphabet, bad padding, whitespace. Decoded length limits (1 byte and 1.5 MB for the portrait, 2048 for the device key, 8192 for the certificate), including the exact boundary and one over |
| Mapping | Namespaces and element order (`03` section 4.2 and 08 section 3.4), `dateFormat` only on dates, `number_of_fishing_rods` integer only, `validUntil = now + ttl` with fake timers, TTL bounds 1 and 315,360,000 and one outside each |
| DER to `r\|\|s` | A fixed vector set: normal signature, `r` shorter than 32 bytes (leading zero removed in DER), `s` shorter than 32 bytes, 33-byte DER integers with a leading zero for the high bit, and an invalid DER input. The output is always 64 bytes (`04` and 08 E23) |
| Signer callback | Calls KMS with `MessageType` `DIGEST`, `SigningAlgorithm` `ECDSA_SHA_256`, the full key ARN, and the SHA-256 of the input. Tags KMS errors so the handler can classify them (finding G3) |
| Error classification | Each row of `03` section 5.2: throttling and limit errors give `SIGNING_THROTTLED` with `retryable: true`, a KMS timeout gives `SIGNING_TIMEOUT`, the access-type errors give `SIGNING_ACCESS_DENIED`, `KMSInternalException` gives `SIGNING_FAILED`, an unknown error gives `INTERNAL_ERROR`. `MdocBuilderError` with violations gives `VALIDATION_FAILED`. The error is detected by `name` as well as `instanceof` (minification, 12 section 3) |
| Response building | `OK` and `ERROR` shapes validate against the response schema. `violations` and `supportedVersions` only where defined. Message length limits |
| Logging | Allowed fields only. Redaction list (`document`, `deviceKey`, `signingCertificate`, `credential`) |

## 4. Lambda handler tests (L2), including the self-verification test

The handler is created with an injected KMS client. In tests, the mocked `SignCommand` handler signs with a software P-256 key generated in the test (`crypto.generateKeyPairSync`, never committed), returns the signature in DER form (as KMS does), and the test certificate is any DER certificate bytes (the Lambda does not validate it). The clock is fixed with Vitest fake timers.

Self-verification test (decided: included in the first implementation, OQ-8.1, D21): for the example request, call the handler and decode the returned `credential` with a test helper that:

1. Decodes Base64URL (and asserts no `=` padding, closing OQ-3.3 for the pinned version).
2. Decodes the outer CBOR map and checks the keys `nameSpaces` and `issuerAuth`.
3. Checks each `IssuerSignedItem` is tag 24, has the four keys, a 16-byte `random`, an integer `digestID`, and that dates are tag 1004 with `YYYY-MM-DD` and the portrait is a byte string.
4. Decodes the MSO (tag 24 payload): `version` 1.0, `digestAlgorithm` SHA-256, `docType` the SIMPLE_MDOC type, `deviceKeyInfo.deviceKey` matches the device key (and, for library 0.2.0, contains `keyAuthorizations`, D18), `validityInfo` tags 0 with `signed` and `validFrom` equal to the fake time and `validUntil = now + ttl`, `status.status_list` has `idx` and `uri`.
5. Recomputes the SHA-256 of every item's tag 24 bytes and compares them with `valueDigests`, for every namespace.
6. Rebuilds the COSE `Sig_Structure` and verifies the ECDSA signature with the public key of the software signer.
7. Checks the unprotected header `33` equals the request's certificate bytes, and the protected header is `{1: -7}`.

This test depends on no Java code, so it is not the D8 equivalence test. It proves the Lambda's output is a well-formed, internally consistent mdoc and that the signing path (hash, DER to `r||s`, assembly) is right. The same decoder helper becomes the verifier used in the smoke check (section 8) and, if built, in the equivalence test (L8).

Other handler cases: version mismatch response, invalid request response with only field paths, each retryable signing error response (`retryable: true`), the access-denied response, an unexpected exception in the library (caught as `INTERNAL_ERROR`, no stack trace or value in the response), and a handler that never throws to the Lambda runtime for any input in the case list.

## 5. Contract tests

Lambda side (L3): the examples in `mdoc-issuer/schema/examples/` (success request, one failing request per error code, success and error responses) validate against `simple-mdoc-request.v1.schema.json` and `simple-mdoc-response.v1.schema.json` (Ajv, same version as runtime). The request schema rejects: unknown top-level property, unknown property in `document` and `context`, `schemaVersion` other than 1, `credentialTtlSeconds` 0 and 315,360,001, a non-integer rod count, an 8193-byte certificate, a portrait longer than 2,097,152 characters. The sentinel test sets a distinctive string in each personal field in turn, makes it invalid, and asserts it appears neither in the response nor in any captured log line (`03` section 9, rule 3).

Java side (L5): serialise the request the Java client would send for the fixture document (a real `DocumentStoreRecord` built from the mock `documents.json` or the refresh credential fixture), and validate it against the schema file. Also check the Java client rejects a response that does not match the response schema. If a Java test cannot read `../mdoc-issuer/schema/` because it runs in a container, the schema is mounted or copied by the test setup (OQ-5.8 in `05`).

Schema compatibility: when `schemaVersion` is bumped, both versions' example files stay in the repository until the old version is removed from the Lambda.

## 6. Java tests (L4, L9)

New unit tests (names working):

| Test class | Cases |
|---|---|
| `ConfigurationServiceTest` (extend) | Flag default `false`; `true` when the variable is `true`; ARN required when enabled; startup fails when enabled without an ARN |
| `ServicesFactory` or handler wiring test | Flag off: the Java builder handler is used. Flag on: the Lambda client handler is used |
| `MdocIssuerLambdaClientTest` | Success; `FunctionError` set; `TooManyRequestsException`, a client timeout and a Lambda timeout each retry exactly once; a second failure throws `MdocException`; a response with `retryable: true` retries once; every non-retryable code throws without retry; invalid and schema-invalid JSON; `status: OK` without a credential; the retry sends an identical request; no request value in logs; the SDK client built with the settings in `03` section 7.1 (per-attempt 7 s, total 16 s, SDK retries off) |
| `SimpleMdocHandlerTest` | Unchanged behaviour with the Java builder; with the Lambda client, the certificate is read through `CertificateProvider` and passed in as DER Base64 |
| `CredentialServiceTest` (existing, extend) | A Lambda failure surfaces as `CredentialServiceException` (the existing catch of `MdocException` covers it); the status list index is requested once even when the Lambda call is retried |

Existing Java integration tests (L9): the workflow `example-credential-issuer-integration-tests.yml` runs a matrix of two credentials only: `DigitalVeteranCard` (jwt) and `org.iso.18013.5.1.mDL` (mdoc). `SIMPLE_MDOC` is not in the matrix, and `integration-tests/mocks/config/documents.json` has no SIMPLE_MDOC document. These tests run with the flag unset (so `false`), and nothing in them changes. They never exercise the new path. Adding a SIMPLE_MDOC row would need a mock document and a test harness that accepts a simple document: the harness's mdoc validators are written for mDL (its ISO schema lists `driving_privileges` and the domestic schema is driving-licence specific, 08 and a look at `test-harness/test/helpers/credential/mdoc/schemas`), so a simple document probably fails its schema checks. This was not run. It is out of scope for this work (OQ-8.4).

A Lambda stub for these tests is not needed: with the flag off, the Lambda is never called.

## 7. Local development

Requirement (user, D21): developers must be able to run the CRI with the flag on, against a local copy of the Lambda, with no AWS account.

| Mode | How | Status |
|---|---|---|
| Default (flag off) | `./gradlew localAwsUp` then `./gradlew run`, as today (`example-credential-issuer/README.md`). No Lambda, no new container, no new variable. The integration-tests compose is unchanged | Required, unchanged |
| Lambda tests | `npm run test`, `npm run test:cov`, `npm run verify` in `mdoc-issuer/` (D17). The local library is used through `12` when wanted | Required |
| Flag on, local Lambda server (primary) | See 7.1 | Required (D21) |
| Flag on, `sam local start-lambda` (optional, higher fidelity) | See 7.2 | Optional |

### 7.1 Local Lambda server

A small Node program in `mdoc-issuer/local/` (not part of the deployed bundle: it is outside the esbuild entry point and not referenced by `template.yaml`). `npm run local` starts it.

| Item | Design |
|---|---|
| What it does | Listens on `http://localhost:3002` (default, `MDOC_ISSUER_LOCAL_PORT`) and implements the one Lambda API call the CRI uses: `POST /2015-03-31/functions/<name>/invocations`. It passes the request body to the real handler in-process and returns the handler result as the response body with the headers the AWS SDK for Java expects (`X-Amz-Request-Id`, status 200, `X-Amz-Function-Error` only for a thrown error or the timeout switch). The deployed code path is the same handler used in Lambda |
| KMS | The handler's KMS client uses the local-kms emulator from the CRI's `docker-compose.yml` (port 4559, the mDoc test key `1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4`, the key in `ConfigurationService`'s default ARN). The endpoint comes from `LOCAL_KMS_ENDPOINT` (default `http://localhost:4559`), which is read only when `MDOC_ISSUER_LOCAL=true`. The server sets that itself. The deployed template sets neither variable, and a unit test asserts the handler ignores `LOCAL_KMS_ENDPOINT` unless `MDOC_ISSUER_LOCAL=true`, so a stray variable cannot redirect signing in AWS |
| Credentials | Dummy local credentials (`na`), as the CRI does for local KMS and S3 |
| Fault switches (included, low priority, OQ-8.10) | `MDOC_ISSUER_LOCAL_FAULT` = `throttle` (HTTP 429 `TooManyRequestsException`), `timeout` (hold the request longer than the CRI's 7 s attempt timeout, or return `FunctionError` with `Task timed out`), `function-error` (generic `FunctionError`), `retryable-error` (a `SIGNING_THROTTLED` response), plus `MDOC_ISSUER_LOCAL_FAIL_FIRST=N` to fail only the first N calls. These let a developer exercise the CRI's retry path locally. They exist only in the local server |
| Library | Uses whatever is in `mdoc-issuer/node_modules`, so the local library workflow in `12` applies directly (symlink with `npm install --no-save`) |
| Node version | Node 22.12 or later is enough for a laptop (`engines.node >=22.12.0`), and CI runs the same server in tests on Node 26 |

CRI side, additions to `ConfigurationService` (names working, in the same style as `getKmsEndpoint`):
- `LAMBDA_ENDPOINT`, default `http://localhost:3002`. Used only when `ENVIRONMENT` is `local` or `ci` (the existing rule in `KmsService.getClient`), as an endpoint override with dummy credentials. In every other environment the client uses the default AWS endpoint and credentials chain.
- `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` default in local mode: `arn:aws:lambda:eu-west-2:000000000000:function:mdoc-issuer-local`, the same style as the local KMS key ARN default. The function name is ignored by the local server.
- `MDOC_ISSUER_LAMBDA_ENABLED` still defaults to `false` everywhere, locally too, so nothing changes for developers who do not ask for it.

How a developer runs it:

```bash
# terminal 1: local AWS emulators for the CRI (DynamoDB, S3, local-kms)
cd example-credential-issuer && ./gradlew localAwsUp

# terminal 2: the local Lambda
cd mdoc-issuer && npm run local

# terminal 3: the CRI with the flag on
cd example-credential-issuer && MDOC_ISSUER_LAMBDA_ENABLED=true ./gradlew run
```

The status list and STS mocks the CRI needs for an end-to-end journey are unchanged (`example-credential-issuer/README.md`). The local certificate comes from the existing local S3 setup (`CERTIFICATES_BUCKET_NAME` default `certificates`).

Local checks that are worth doing: issue a SIMPLE_MDOC and decode it with the verifier (section 8.1 step 3); set a fault switch and confirm the CRI retries exactly once and then fails with `CredentialServiceException`; set `MDOC_ISSUER_LAMBDA_ENABLED=false` and confirm the Java builder still issues.

### 7.2 `sam local start-lambda` (optional)

Gives the real Lambda container image and an esbuild build of the template's function. Requirements: Docker, SAM CLI 1.173.0 or later (`nodejs26.x`, `05` C1; the local SAM 1.166.2 rejects it), and a build with `sam build`. The CRI points `LAMBDA_ENDPOINT` at the port `sam local start-lambda` prints. KMS inside the container must reach the local-kms emulator (`host.docker.internal`), so `LOCAL_KMS_ENDPOINT` and `MDOC_ISSUER_LOCAL=true` would be set in a `sam local` environment file. Not run for this design (untested, 12 OQ-12.2). It is optional because 7.1 covers the same CRI-side behaviour with less setup.

## 8. Deployed smoke checks (L10)

These are manual and done once per environment during the rollout in `02` section 8. The AWS commands that support them are set out in `09-aws-verification-checklist.md`.

### 8.1 Direct invoke (Lambda and KMS, without the CRI)

Purpose: prove the Lambda, its role, the key policy, the endpoints and the certificate before the CRI is involved.

1. Prepare a request: the example from `03` section 8 with fabricated personal data, a fresh device public key (SPKI, generated for the test), the real signing certificate for that environment (read from the certificate bucket, `sign/<keyId>/certificate.pem`, converted to DER Base64), the environment's real `signingKeyArn`, a status list entry with a test index and URI. The values are not personal data.
2. Invoke the function `mdoc-issuer-<environment>` with the AWS CLI from a role allowed to call `lambda:InvokeFunction` (not run by this plan). Save the response.
3. Expect `status: OK`. Decode the credential with the verifier from section 4, run as `npm run verify:credential -- <file or string>` (decided, OQ-8.6; the same code as the test helper, with the certificate taken from the credential's own `x5chain`). Verify digests, the signature against the certificate's public key, the x5chain, the key info and the dates.
4. Check the Lambda log for the request ID with `status OK`, no values.
5. Check CloudTrail in the key account: `Sign` by `mdoc-issuer-<environment>-lambda-role`, no error (`04` U-K8).
6. Negative checks (optional but cheap): send the request with `schemaVersion` 2 and with a bad date, and confirm the typed error responses.

### 8.2 Through the CRI

1. Set the flag `true` for the environment in the CRI template and deploy the CRI.
2. Obtain a credential offer for a SIMPLE_MDOC document (the existing offer endpoint, as the integration workflow's `curl` step does for the supported types) and issue the credential through the wallet journey: the GOV.UK Wallet app build for that environment, which verifies the credential and shows the fields. The test harness is not used for SIMPLE_MDOC (section 6).
3. Check the CRI log shows no error and the Lambda `RequestId`, check the Lambda log shows `OK`, and CloudTrail shows `Sign` by the Lambda role.
4. Re-issue once to cover the refresh path (`loadRefreshCredential` uses the SIMPLE_MDOC refresh fixture, 08 section 2.2).
5. Flip the flag back to `false` in a rehearsal in dev only, to confirm the rollback procedure works and the Java path still issues a valid credential (`04` section 5.4).

### 8.3 Exit criteria per environment

All of: 8.1 passes, 8.2 passes, rollback rehearsed once (dev only), no unexpected error in the logs for the session. The next environment starts after these are met.

## 9. Tests that are deliberately not planned

- Load or performance tests: not needed for an example CRI (reserved concurrency 10 is above the expected load). Cold start and KMS latency are not measured (OQ-4.4, D14).
- Alarm tests: no alarms (D20).
- A test of KMS itself or of cross-account policies in CI: only the smoke checks and the AWS checklist do that.
- Fuzzing: not planned. The schema and the validation tests cover the input space.
- Tests of the library's own encoding: the library has them (byte-exact tests derived from cbor.me). The Lambda tests verify the library's output decodes and verifies, not its internals.

## 10. Optional: structural equivalence with the Java builder (L8, D8)

Nice to have and low priority. If it is built later:
- Fixtures: `contract-fixtures/simple-mdoc/` at the repository root with the shared request, the device key, the fixed time, and `expected-normalised.json`.
- Java test: builds a credential with a software signer and fixed clock, decodes it with the Java test helpers (or a small decoder), normalises it, compares with `expected-normalised.json`, and verifies digests and signature.
- Lambda test: the same through the handler, using the section 4 helper.
- Normalisation list and requirements: `08` section 2.6. With library `0.2.0` pinned (D18) the `keyAuthorizations` difference does not need to be normalised away. After a bump to a release without it, the expected file changes in the same pull request.
- Both tests run in PR checks, and a change to `mdoc-issuer/schema/**` or the fixtures triggers both (`05` 5.3).

## 11. Decisions and open items from this task

Decided by the user (recorded as D21 in `01-requirements-and-decisions.md`):

| ID | Item | Decision |
|---|---|---|
| OQ-8.1 | Self-verification test in the first implementation | Yes (section 4) |
| OQ-8.3 | Local development with the flag on | Required. Local Lambda server as the primary mode, `sam local` optional (section 7) |
| OQ-8.4 | SIMPLE_MDOC row in the Java integration matrix | No |
| OQ-8.5 | Who runs the smoke checks per environment | Out of scope. Sections 8.1 to 8.3 describe the steps only |
| OQ-8.6 | `npm run verify:credential` script | Yes, in the first implementation |

| ID | Item | Decision |
|---|---|---|
| OQ-8.10 | Fault switches in the local server (`MDOC_ISSUER_LOCAL_FAULT`, `MDOC_ISSUER_LOCAL_FAIL_FIRST`) | Yes: included, low priority |
| OQ-8.11 | Optional flag-on profile in the integration-tests compose | No |

No open items remain in this file. The smaller points OQ-8.7 to OQ-8.9 in `02-architecture.md` section 10 are still open.
