# 03 Lambda contract (CRI to mdoc issuer Lambda)

Status: Reviewed (Task 11, ready for sign-off). Written in Task 4. Decisions used: D1, D2, D3, D7, D10, D11, D12, D14, D15, D18, D20. Facts from `08-investigations.md` sections 2 and 3.
Depends on checklist results: no. Open questions OQ-4.1 to OQ-4.7 were answered by the user and are recorded in section 10.

A developer on either side should be able to code against this file alone. Names marked "working" were approved in Task 6 (D19, D15); the final per-environment values are in `06` section 4.

## 1. Overview

| Item | Value |
|---|---|
| Caller | `SimpleMdocHandler` in the Java CRI, when `MDOC_ISSUER_LAMBDA_ENABLED=true` (D1) |
| Callee | Node Lambda `<function-name>` (working name `mdoc-issuer-<environment>`, fixed per environment, D11) |
| Transport | AWS SDK `LambdaClient.invoke`, `InvocationType=RequestResponse`, payload is the JSON request body in UTF-8 (D2). No API Gateway, no Function URL |
| Scope | `SIMPLE_MDOC` only. The Lambda rejects any other `docType` |
| Request and response | JSON, versioned by `schemaVersion` (D12). Section 4 and 5 |
| Success output | The credential string, Base64URL without padding, the same format the Java builder returns (`MdocCredentialBuilder` returns Base64URL, no padding, and the library's `asBase64Url()` was tested to emit no `=`) |
| Errors | Returned as a normal JSON response with `status: "ERROR"` and a typed `error.code`. Lambda `FunctionError` is reserved for crashes and timeouts |
| State | None. The call has no side effect other than a KMS `Sign` request, so a repeated call is safe (idempotent in effect, though not in output: salts, digest IDs and signature differ) |

### What each side owns

| Java CRI | Lambda |
|---|---|
| Gets the document from the document store, the status list entry, the device key from the proof JWT, the signing certificate from S3 (`CertificateProvider`), and the TTL | All mdoc mapping: namespaces, element order, date parsing and FullDate tagging, Base64 decoding, integer checks |
| Sends the raw document JSON unchanged (snake_case, `dd-MM-yyyy` dates, Base64 portrait) | Builds `MdocBuilderInput`, runs the library, signs with KMS (D3), returns the Base64URL credential |
| Encodes binary values as standard Base64 | Computes `validUntil = now + credentialTtlSeconds` |
| Retries once (section 7) and maps failures to `CredentialServiceException` | Classifies errors as retryable or not |

## 2. Where the contract lives and who owns it

- Single source: JSON Schema files in the Lambda directory, `<lambda-dir>/schema/simple-mdoc-request.v1.schema.json` and `simple-mdoc-response.v1.schema.json` (working paths; sections 4.3 and 5.3 hold the v1 text).
- Owner: the team that owns the Lambda. `.github/CODEOWNERS` has only the global `*` rule today, which already covers `mdoc-issuer/schema/**` and the Java contract test, so no CODEOWNERS change is needed unless the owners should differ (`05-cicd-and-tooling.md` C10).
- Consumers:
  - The Lambda validates every request against the schema at runtime (with a JSON Schema validator such as Ajv, pinned) and then runs the checks the schema cannot express (section 4.4). One schema means the runtime check and the documented contract cannot drift.
  - The Java CRI has a contract test that serialises a real request and validates it against the schema file. The Java and Lambda code are in the same repository, so the Gradle test can read the schema by relative path. A change under `<lambda-dir>/schema/**` must trigger both the Lambda and the CRI PR checks (path filter, Task 5).
- Examples in section 8 are also the test fixtures for both sides (stored next to the schema, `<lambda-dir>/schema/examples/`).

## 3. Versioning and mismatch behaviour

- `schemaVersion` is an integer. This document defines version `1`.
- Rule: any change to a request or response that an existing reader could misread bumps the version. That includes adding a required field, adding any field (because the schema rejects unknown properties), changing a meaning, or tightening a limit. Changing text in `message` strings does not.
- The Lambda supports a set of versions, initially `{1}`, and declares it in an environment variable `SUPPORTED_SCHEMA_VERSIONS` (working name).
- Check order: `schemaVersion` is read first, before any other validation, so that a request in another version never produces confusing field errors.
- Mismatch handling:
  - The `schemaVersion` is missing, not an integer, or not in the supported set: the Lambda returns `error.code = "SCHEMA_VERSION_UNSUPPORTED"`, `retryable: false`, and `error.supportedVersions: [..]`. It does not build anything.
  - The CRI treats this as non-retryable, throws `MdocException` (which `CredentialService` already catches and turns into `CredentialServiceException`, see 08 section 2.1), logs the code and the supported versions, and does not fall back (D10). The way back is the flag, `MDOC_ISSUER_LAMBDA_ENABLED=false`.
  - A response whose `schemaVersion` the CRI does not understand is treated the same way, as a non-retryable failure.
- Deployment order for a version change: deploy the Lambda supporting both versions N and N+1 first, then the CRI sending N+1, then (later) remove N. Never deploy a CRI that sends a version no deployed Lambda supports, in any environment. This ordering goes into the rollout steps in `11-implementation-outline.md`.
- Because the CRI and Lambda are separate pipelines, a deployment that violates the order fails closed: every SIMPLE_MDOC issuance fails with `SCHEMA_VERSION_UNSUPPORTED` until fixed or the flag is turned off.

## 4. Request

### 4.1 Shape

```json
{
  "schemaVersion": 1,
  "document": {
    "family_name": "...", "given_name": "...", "portrait": "<standard base64>",
    "birth_date": "dd-MM-yyyy", "issue_date": "dd-MM-yyyy", "expiry_date": "dd-MM-yyyy",
    "issuing_country": "...", "document_number": "...",
    "type_of_fish": "...", "number_of_fishing_rods": 2
  },
  "context": {
    "docType": "uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1",
    "deviceKey": "<standard base64 of SPKI DER>",
    "signingCertificate": "<standard base64 of X.509 DER>",
    "signingKeyArn": "arn:aws:kms:<region>:<account>:key/<key-id>",
    "statusList": { "idx": 123, "uri": "https://..." },
    "credentialTtlSeconds": 2592000
  }
}
```

### 4.2 Field reference

| Field | Type | Source in the CRI | Rules (enforced by the schema unless noted) | Maps to library field |
|---|---|---|---|---|
| `schemaVersion` | integer | constant `1` | const `1` | none |
| `document` | object | `documentStoreRecord.getData()` exactly as stored, unchanged | exactly the 10 properties below, no others (this matches Java today: Jackson rejects unknown properties on `SimpleDocument`) | `nameSpaces` |
| `document.family_name` | string | document store | required, 1 to 150 characters. Latin-1 is checked by the library (D7) | ISO `family_name` |
| `document.given_name` | string | document store | same | ISO `given_name` |
| `document.portrait` | string | document store | required, standard Base64 alphabet with padding, decoded size 1 byte to 1,572,864 bytes (so the string is at most 2,097,152 characters). Strictness of the alphabet and padding is checked by code (4.4) | ISO `portrait` (byte string) |
| `document.birth_date` | string | document store | required, pattern `dd-MM-yyyy`. A real calendar date is checked by code (4.4) | ISO `birth_date`, tag 1004 |
| `document.issue_date` | string | document store | same | ISO `issue_date`, tag 1004 |
| `document.expiry_date` | string | document store | same | ISO `expiry_date`, tag 1004 |
| `document.issuing_country` | string | document store | required, 1 to 150 characters | ISO `issuing_country` |
| `document.document_number` | string | document store | same | ISO `document_number` |
| `document.type_of_fish` | string | document store | same | SIMPLE_MDOC `type_of_fish` |
| `document.number_of_fishing_rods` | integer | document store | required, whole number in the Java `int` range (-2147483648 to 2147483647). Today a missing value silently becomes 0 in Java, and the contract requires it (finding N3) | SIMPLE_MDOC `number_of_fishing_rods` |
| `context.docType` | string | `CredentialType.SIMPLE_MDOC.getType()` | const `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1`. The Lambda also uses it as the SIMPLE_MDOC namespace name | `documentType` |
| `context.deviceKey` | string | `ProofJwtData.publicKey().getEncoded()` (X.509 SPKI), standard Base64 | required, decoded 1 to 2,048 bytes, P-256 EC only (checked by the library) | `deviceKey` |
| `context.signingCertificate` | string | `certificateProvider.getSigningCertificate(keyId).getEncoded()` (DER), standard Base64 | required, decoded 1 to 8,192 bytes. Only this leaf certificate is sent and used | `certificateChain[0]` |
| `context.signingKeyArn` | string | `configurationService.getDocumentSigningKey1Arn()` | pattern `arn:aws[-a-z]*:kms:<region>:<12 digits>:key/<id>`. Passed as `KeyId` to `kms:Sign`. IAM on the Lambda role limits which keys it can actually use (04) | none (signer only) |
| `context.statusList.idx` | integer | `StatusListInformation.idx()` | required, 0 to 4,294,967,295 | `statusList.idx` |
| `context.statusList.uri` | string | `StatusListInformation.uri()` | required, 1 to 2,048 characters, a valid URL (checked by the library) | `statusList.uri` |
| `context.credentialTtlSeconds` | integer | `documentStoreRecord.getCredentialTtlSeconds()` | required, 1 to 315,360,000 (10 years). Stricter than Java (any `long`). The bounds were accepted by the user (OQ-4.1). Fixture value 2,592,000 | `credentialValidity.validUntil = now + ttl` |

Not sent in version 1: `earliestValidFrom`, `expectedUpdate` (the Java SIMPLE_MDOC handler passes no `expectedUpdateSeconds` today; adding it needs a new schema version), and the full certificate chain.

### 4.3 Request JSON Schema, version 1

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "simple-mdoc-request.v1.schema.json",
  "title": "SIMPLE_MDOC build request v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "document", "context"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "document": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "family_name", "given_name", "portrait", "birth_date", "issue_date",
        "expiry_date", "issuing_country", "document_number", "type_of_fish",
        "number_of_fishing_rods"
      ],
      "properties": {
        "family_name": { "$ref": "#/$defs/text" },
        "given_name": { "$ref": "#/$defs/text" },
        "portrait": {
          "type": "string",
          "minLength": 4,
          "maxLength": 2097152,
          "pattern": "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$"
        },
        "birth_date": { "$ref": "#/$defs/ddMMyyyy" },
        "issue_date": { "$ref": "#/$defs/ddMMyyyy" },
        "expiry_date": { "$ref": "#/$defs/ddMMyyyy" },
        "issuing_country": { "$ref": "#/$defs/text" },
        "document_number": { "$ref": "#/$defs/text" },
        "type_of_fish": { "$ref": "#/$defs/text" },
        "number_of_fishing_rods": {
          "type": "integer",
          "minimum": -2147483648,
          "maximum": 2147483647
        }
      }
    },
    "context": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "docType", "deviceKey", "signingCertificate", "signingKeyArn",
        "statusList", "credentialTtlSeconds"
      ],
      "properties": {
        "docType": {
          "const": "uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1"
        },
        "deviceKey": {
          "type": "string", "minLength": 4, "maxLength": 2732,
          "pattern": "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$"
        },
        "signingCertificate": {
          "type": "string", "minLength": 4, "maxLength": 10924,
          "pattern": "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$"
        },
        "signingKeyArn": {
          "type": "string",
          "pattern": "^arn:aws[-a-z]*:kms:[a-z0-9-]+:[0-9]{12}:key/[A-Za-z0-9-]+$"
        },
        "statusList": {
          "type": "object",
          "additionalProperties": false,
          "required": ["idx", "uri"],
          "properties": {
            "idx": { "type": "integer", "minimum": 0, "maximum": 4294967295 },
            "uri": { "type": "string", "minLength": 1, "maxLength": 2048 }
          }
        },
        "credentialTtlSeconds": { "type": "integer", "minimum": 1, "maximum": 315360000 }
      }
    }
  },
  "$defs": {
    "text": { "type": "string", "minLength": 1, "maxLength": 150 },
    "ddMMyyyy": { "type": "string", "pattern": "^[0-9]{2}-[0-9]{2}-[0-9]{4}$" }
  }
}
```

The schema is the structural contract. The Latin-1 rule, the URL check and the key checks are enforced by the library, and the date, Base64 and string-to-binary checks by code, as listed next.

### 4.4 Checks done by code, after the schema

| Check | Reason |
|---|---|
| `schemaVersion` check happens before the schema (section 3) | Mismatch must give `SCHEMA_VERSION_UNSUPPORTED`, not field errors |
| Dates: parse day, month and year from `dd-MM-yyyy`, build `Date.UTC(y, m-1, d)` and verify the parts round-trip (rejects 31-02, because `Date.UTC` would roll over into March) | The library gets `Date` objects, so impossible dates must be caught first. Java's SMART resolver may clamp them, so the Lambda is stricter (08 section 3.4) |
| Base64: the schema pattern already rejects characters outside the alphabet and bad padding. Decoded length is then compared with the byte limits | `Buffer.from(x, "base64")` is lenient and would skip bad characters |
| Library validation (`MdocBuilderError.violations`) | Latin-1, string lengths, URL, key type and curve, `validUntil` in the future |
| Nice to have, low priority (OQ-4.3, decided): after signing, verify the signature with the public key in `signingCertificate`. Not part of the first implementation | Would catch a certificate that does not match the KMS key, which the library cannot detect and which would otherwise yield a credential that fails verification in the wallet |

## 5. Response

### 5.1 Shape

Both outcomes are normal JSON responses (the Lambda handler returns, it does not throw).

Success:

```json
{
  "schemaVersion": 1,
  "status": "OK",
  "credential": "<Base64URL, no padding>",
  "meta": { "issuerVersion": "<lambda version>", "libraryVersion": "<mdoc builder library version>" }
}
```

Failure:

```json
{
  "schemaVersion": 1,
  "status": "ERROR",
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Input validation failed",
    "retryable": false,
    "violations": [ { "field": "document.portrait", "message": "must not be empty" } ],
    "supportedVersions": [1]
  },
  "meta": { "issuerVersion": "...", "libraryVersion": "..." }
}
```

`violations` is present only for `INVALID_REQUEST` and `VALIDATION_FAILED`. `supportedVersions` only for `SCHEMA_VERSION_UNSUPPORTED`. The response `schemaVersion` is the highest version the Lambda supports when the request's version was unusable, otherwise the request's version.

### 5.2 Error codes

| `error.code` | When | `retryable` | CRI action |
|---|---|---|---|
| `SCHEMA_VERSION_UNSUPPORTED` | Missing or unsupported `schemaVersion` | false | `MdocException`, no retry, log supported versions |
| `INVALID_REQUEST` | The request does not match the JSON Schema, or fails the code checks in 4.4 (impossible date, bad Base64) | false | `MdocException`, no retry |
| `UNSUPPORTED_DOC_TYPE` | `context.docType` is not a supported type | false | `MdocException`, no retry |
| `VALIDATION_FAILED` | The library rejected the input (`MdocBuilderError` with `violations`, or a device key import failure) | false | `MdocException`, no retry. Validation errors never retry (D10) |
| `SIGNING_THROTTLED` | KMS `ThrottlingException` or `LimitExceededException` (found in the `cause` of the library's signer error) | true | Retry once |
| `SIGNING_TIMEOUT` | The KMS call timed out inside the Lambda | true | Retry once |
| `SIGNING_ACCESS_DENIED` | KMS `AccessDeniedException`, `DisabledException`, `KeyUnavailableException`, `NotFoundException`, `InvalidKeyUsageException` | false | `MdocException`. Almost certainly a cross-account grant or key policy problem (04). Alarm on this code |
| `SIGNING_FAILED` | Any other signing error, including `KMSInternalException`. If the optional post-sign verification is ever built, also a certificate and key mismatch | false | `MdocException` |
| `INTERNAL_ERROR` | Anything unexpected inside the handler that was caught | false | `MdocException`. Not retried because the cause is unknown and R7 limits retries to throttling and timeouts |

The library wraps signer failures as an opaque `MdocBuilderError("Signing function threw an error", { cause })`. The Lambda's signing callback therefore must tag KMS errors itself (for example by throwing its own error class that carries the KMS error name) so the handler can classify them from the `cause` (finding G3).

Not in the response: whether the failure was a throttle at the Lambda service layer (429), an invocation timeout, or a crash. Those never reach the handler. They surface on the CRI side as a `TooManyRequestsException` or `SdkClientException`, or as a `FunctionError` (section 6).

### 5.3 Response JSON Schema, version 1

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "simple-mdoc-response.v1.schema.json",
  "title": "SIMPLE_MDOC build response v1",
  "oneOf": [
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["schemaVersion", "status", "credential"],
      "properties": {
        "schemaVersion": { "type": "integer" },
        "status": { "const": "OK" },
        "credential": { "type": "string", "minLength": 1, "pattern": "^[A-Za-z0-9_-]+$" },
        "meta": { "$ref": "#/$defs/meta" }
      }
    },
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["schemaVersion", "status", "error"],
      "properties": {
        "schemaVersion": { "type": "integer" },
        "status": { "const": "ERROR" },
        "error": {
          "type": "object",
          "additionalProperties": false,
          "required": ["code", "message", "retryable"],
          "properties": {
            "code": {
              "enum": [
                "SCHEMA_VERSION_UNSUPPORTED", "INVALID_REQUEST", "UNSUPPORTED_DOC_TYPE",
                "VALIDATION_FAILED", "SIGNING_THROTTLED", "SIGNING_TIMEOUT",
                "SIGNING_ACCESS_DENIED", "SIGNING_FAILED", "INTERNAL_ERROR"
              ]
            },
            "message": { "type": "string", "maxLength": 300 },
            "retryable": { "type": "boolean" },
            "violations": {
              "type": "array",
              "maxItems": 100,
              "items": {
                "type": "object",
                "additionalProperties": false,
                "required": ["field", "message"],
                "properties": {
                  "field": { "type": "string", "maxLength": 300 },
                  "message": { "type": "string", "maxLength": 300 }
                }
              }
            },
            "supportedVersions": { "type": "array", "items": { "type": "integer" } }
          }
        },
        "meta": { "$ref": "#/$defs/meta" }
      }
    }
  ],
  "$defs": {
    "meta": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "issuerVersion": { "type": "string" },
        "libraryVersion": { "type": "string" }
      }
    }
  }
}
```

The CRI treats an unparsable response, a response that does not match this schema, `status: "OK"` with a missing credential, and a `FunctionError` field on the Lambda result as failures (section 6).

## 6. CRI invocation behaviour (Java side interface)

Configuration (env vars, working names):

| Variable | Meaning | Default |
|---|---|---|
| `MDOC_ISSUER_LAMBDA_ENABLED` | The flag from D1. `true` sends SIMPLE_MDOC builds to the Lambda | `false` (and `false` in local and CI) |
| `LAMBDA_ENDPOINT` | Local development only: endpoint override for the `LambdaClient`, used when `ENVIRONMENT` is `local` or `ci`, default `http://localhost:3002` (`07` section 7) | not set in deployed environments |
| `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` | Built in the CRI template from the fixed function name, region and account (D11, R6), for example `!Sub arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:<function-name>` | none. Required when the flag is on, and startup fails if it is on and this is missing |

Invocation:
- `LambdaClient` with the settings in section 7. `FunctionName` is the ARN. The ECS task role needs `lambda:InvokeFunction` on that ARN only (D2, `04` 5.3).
- After `invoke`: if the result has `functionError()` set, treat it as a failure (the payload then contains `errorType` and `errorMessage`, for example `Task timed out after N seconds`). Otherwise parse the payload as the response in 5.1.
- Use the credential string as today. The rest of `CredentialService` (saving the stored credential, response) is unchanged.
- The status list index is allocated before the call, so any failure wastes one index (accepted, 08 section 2.5).
- The Java side keeps fetching the certificate through `CertificateProvider` (D3). A failure there stays a `CertificateException` or `ObjectStoreException` as today.
- With the flag off, the Java builder is used exactly as today, and no Lambda client or config is needed.

Failure mapping: every failure after the retry rule becomes `MdocException` (already in `CredentialService`'s catch list), then `CredentialServiceException("Failed to issue credential due to an internal error")`. There is no fallback to the Java builder (D10).

## 7. Timeouts, retry and limits

### 7.1 Values

| Setting | Value | Reason |
|---|---|---|
| Lambda function timeout | 5 s | Work is: parse, validate, build CBOR (a few ms), SHA-256, one KMS `Sign` (normally tens of ms). A 5 s ceiling lets a stuck call fail fast. The sibling Lambda uses 15 s, which is for a heavier job |
| Lambda memory | 512 MB, arm64 | Same as the sibling Lambda. Can be changed later in the template (OQ-4.4) |
| Lambda KMS client retries | 1 attempt (no SDK retry) | The CRI owns the single bounded retry. SDK retries inside the Lambda would multiply attempts |
| KMS call timeout inside the Lambda | 2 s (`requestTimeout`) | Leaves room for cold start inside 5 s |
| CRI `LambdaClient` per-attempt timeout (`apiCallAttemptTimeout`) | 7 s | Longer than the Lambda timeout, so a Lambda timeout is reported by Lambda (as a `FunctionError`) and not as a client timeout |
| CRI total timeout (`apiCallTimeout`) | 16 s | Two attempts of 7 s plus the retry delay |
| CRI SDK built-in retries | Disabled (`doNotRetry`) | The one retry in 7.2 is explicit, so the count is exact |
| Retry delay | 250 ms plus up to 100 ms random jitter | Short, because the request path is interactive |
| Reserved concurrency | 10 in every environment (D19), subject to the account quota check (CL-L02) | The CRI runs one ECS task, so the load is low (`02` section 5) |
| Worst-case added latency in the CRI | about 14.4 s (7 + 0.35 + 7) when both attempts time out, plus the status list call (up to the 5 s `httpClient` timeout) | Both are within the ALB idle timeout of 60 s (`deploy/template.yaml`). The wallet's own client timeout is out of scope (OQ-4.5, ignored by the user) |

The cold start of a 500 KB esbuild bundle is expected to be under a second, but that is an estimate and was not measured. The user decided no dedicated measurement task is needed (OQ-4.4). The values above stand as the starting configuration and can be changed in the template later.

### 7.2 Retry rule (R7, D10)

One retry, at most, and only for:
1. A Lambda service throttle (`TooManyRequestsException`, HTTP 429): the platform did not run the code.
2. A client side timeout or connection timeout (`SdkClientException`, including `ApiCallAttemptTimeoutException`).
3. A `FunctionError` whose message is a Lambda timeout (`Task timed out after`).
4. A response with `status: "ERROR"` and `error.retryable: true` (`SIGNING_THROTTLED`, `SIGNING_TIMEOUT`).

Never retried (including transient Lambda 5xx errors, removed to keep the rule simple, OQ-4.6): every other error code, including all validation errors, `SCHEMA_VERSION_UNSUPPORTED`, `SIGNING_ACCESS_DENIED`, `INTERNAL_ERROR`; an unparsable or schema-invalid response; any other `FunctionError` (a crash). After the retry fails, throw `MdocException`. The second attempt sends exactly the same request, so the retry is safe.

The rule matches R7 exactly: throttling and timeouts only.

### 7.3 Size limits and payload

- Lambda synchronous invoke limit is 6 MB for the request and the response.
- Largest request the schema allows: portrait up to 2,097,152 Base64 characters, plus about 14 KB of everything else, so about 2.1 MB. The response credential is about the same size. Both are well under 6 MB.
- Real fixture sizes: the integration-test fixtures in `integration-tests/mocks/config/documents.json` have portraits of 82,288 Base64 characters, and the refresh credential fixture is about 50 KB, so a request is about 85 KB. The real document store portrait size in dev and above is not known (the 1.5 MB library limit is the effective bound).
- Request and response are not compressed.

## 8. Examples

The full example files live in `<lambda-dir>/schema/examples/` once created. Values below are abridged (`...` replaces long Base64).

Request (abridged):

```json
{
  "schemaVersion": 1,
  "document": {
    "family_name": "Refresh-Surname",
    "given_name": "Refresh FirstName",
    "portrait": "/9j/4AAQSkZJRgABAQEASABIAAD/...",
    "birth_date": "15-06-1990",
    "issue_date": "01-01-2024",
    "expiry_date": "01-01-2034",
    "issuing_country": "GB",
    "document_number": "RFH123456",
    "type_of_fish": "Salmon",
    "number_of_fishing_rods": 2
  },
  "context": {
    "docType": "uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1",
    "deviceKey": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...",
    "signingCertificate": "MIIC...",
    "signingKeyArn": "arn:aws:kms:eu-west-2:000000000000:key/1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4",
    "statusList": { "idx": 123, "uri": "https://status-list.example/statuslists/abc" },
    "credentialTtlSeconds": 2592000
  }
}
```

(The values match the refresh credential fixture and the localstack default key ARN from `ConfigurationService`.)

Success response:

```json
{ "schemaVersion": 1, "status": "OK", "credential": "o2ZuYW1lU3BhY2Vz...", "meta": { "issuerVersion": "0.0.1", "libraryVersion": "0.2.0" } }
```

Validation failure:

```json
{
  "schemaVersion": 1, "status": "ERROR",
  "error": {
    "code": "INVALID_REQUEST", "message": "Request does not match schema v1", "retryable": false,
    "violations": [ { "field": "document.birth_date", "message": "must be a real date in dd-MM-yyyy format" } ]
  }
}
```

Version mismatch (request sent `"schemaVersion": 2`):

```json
{
  "schemaVersion": 1, "status": "ERROR",
  "error": { "code": "SCHEMA_VERSION_UNSUPPORTED", "message": "schemaVersion 2 is not supported", "retryable": false, "supportedVersions": [1] }
}
```

Retryable signing failure:

```json
{
  "schemaVersion": 1, "status": "ERROR",
  "error": { "code": "SIGNING_THROTTLED", "message": "KMS throttled the sign request", "retryable": true }
}
```

## 9. Logging and PII

The request holds personal data (names, dates of birth, document number, portrait) and the response holds a signed credential.

Rules, for the Lambda and for the CRI client code:
1. Never log the request body, any `document.*` value, `context.deviceKey`, `context.signingCertificate`, the response `credential`, or exception messages that might echo them. Do not log the raw Lambda payload at any level, and do not enable AWS SDK wire or payload logging for this client.
2. Allowed in logs: `schemaVersion`, `status`, `error.code`, `retryable`, the attempt number, `context.statusList.idx`, the key ARN, the AWS request ID, durations, payload sizes in bytes, `meta` versions, and the `field` paths from `violations` (the paths, such as `document.portrait`, never a value).
3. Violation `message` text comes from the library or from this contract. All custom library messages are static text (08 section 3), but Zod's default messages were not checked for echoing input. A required test sends a distinctive sentinel value in each field in turn and asserts that the sentinel appears neither in the response nor in any log line.
4. The Lambda uses a structured logger (the sibling Lambda uses `@aws-lambda-powertools/logger`) with no automatic event logging (`logEvent` off), and a redaction list for the keys `document`, `deviceKey`, `signingCertificate`, `credential`.
5. No CloudWatch alarms or dashboards are built for the Lambda (D20). If they are added later, they should use `error.code` only, never request values.
6. CRI side: log `error.code`, `retryable` and attempt only. Use a generic exception message for `CredentialServiceException`, as today.

## 10. Open items and decisions from this task

All answered by the user. No open items remain in this file, apart from the nice-to-have item.

| ID | Item | Decision | Effect |
|---|---|---|---|
| OQ-4.1 | `credentialTtlSeconds` bounds (1 to 315,360,000) | Accepted | Schema v1 text stands |
| OQ-4.2 | Extra allowlist check of `signingKeyArn` in the Lambda | No. Rely on the IAM limit only (D3, 04) | No allowlist env var. Task 7 must make the IAM `kms:Sign` resource specific to the key |
| OQ-4.3 | Verify the signature against the certificate after signing | Yes, but nice to have and low priority | Not in the first implementation. Placed after the core phases in `11-implementation-outline.md` |
| OQ-4.4 | Measure cold start and KMS latency, then tune | No dedicated task | Starting values stay as in 7.1 |
| OQ-4.5 | Wallet's client timeout for the credential endpoint | Ignored | Removed as a concern |
| OQ-4.6 | Retrying transient Lambda 5xx | Keep it simple: removed | Retry rule is throttling and timeouts only (7.2) |
| OQ-4.7 | Working names (`schemaVersion`, `document`, `context`, `signingKeyArn`, env vars) | All good | Names stand. Only the function name and env var values are fixed in Task 6 |

These are recorded as decision D14 in `01-requirements-and-decisions.md`.
