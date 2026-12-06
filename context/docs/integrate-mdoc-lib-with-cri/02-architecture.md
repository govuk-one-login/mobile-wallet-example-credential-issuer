# 02 Architecture

Status: Reviewed (Task 11, ready for sign-off). Written in Task 8. Inputs: D1, D2, D3, D10, D11, D12, D14, D19, D20; `03-lambda-contract.md`; `04-cross-account-access.md`; `06-infrastructure-and-deployment.md`.
Depends on checklist results: yes, for the rollout gates that rely on AWS facts (grants, endpoints, quotas). Those are in `09-aws-verification-checklist.md`.

## 1. Purpose and scope

With the flag on, the Java example CRI sends the `SIMPLE_MDOC` build to a Node Lambda (`mdoc-issuer`) that wraps `@govuk-one-login/mobile-wallet-mdoc-builder` and signs with KMS. `MOBILE_DRIVING_LICENCE` and all JWT credentials stay in Java. With the flag off, the Java builder runs exactly as today.

## 2. Components

| Component | Where | Role |
|---|---|---|
| `CredentialService`, `SimpleMdocHandler` | Java CRI (`example-credential-issuer`) | Orchestrates issuance. `SimpleMdocHandler` becomes the point that chooses between the Java builder and the Lambda client |
| `MdocIssuerLambdaClient` (new, name working) | Java CRI | Builds the request (`03` section 4), invokes the Lambda with the SDK `LambdaClient`, applies the timeout and the one retry (`03` section 7), parses the response, maps failures to `MdocException` |
| `CertificateProvider`, `ConfigurationService` | Java CRI (existing) | Certificate from S3 by key ID (unchanged). `ConfigurationService` gains the flag and the function ARN (`03` section 6) |
| `MdocCredentialBuilder<SimpleDocument>` | Java CRI (existing) | The Java builder, the off-state and the rollback |
| `mdoc-issuer` Lambda | `mdoc-issuer/` (new) | Validates the request against the JSON Schema, maps it to `MdocBuilderInput`, calls `buildMdoc` with a KMS signing callback, returns the credential |
| `@govuk-one-login/mobile-wallet-mdoc-builder` `0.2.0` (pinned, D18) | npm | Builds the IssuerSigned structure, calls the signing callback |
| KMS document signing key | Build account for dev, build and staging, integration account for integration (`04` section 2) | Signs the SHA-256 digest of the `Sig_Structure` |
| Certificate bucket | Same accounts | Holds `sign/<keyId>/certificate.pem`, read by Java only |
| Status list service | Existing | Allocates the status index, called by Java before the build (unchanged) |
| Local Lambda server | `mdoc-issuer/local/` (new, not deployed) | Local stand-in for the Lambda Invoke API that runs the real handler against local-kms, so the CRI can run end to end on a laptop with the flag on (`07` section 7) |
| JSON Schemas | `mdoc-issuer/schema/` | The versioned contract, used by the Lambda at runtime and by a Java contract test (`03` section 2) |

```mermaid
flowchart LR
  wallet["Wallet / test harness"] --> alb["ALB + API Gateway"] --> cri["Java CRI (ECS)"]
  cri --> docstore["Document store"]
  cri --> status["Status list service"]
  cri --> s3["S3 certificate bucket"]
  cri -- "flag off" --> javab["Java MdocCredentialBuilder"]
  javab --> kms["KMS doc signing key"]
  cri -- "flag on: LambdaClient.invoke (IAM)" --> fn["mdoc-issuer Lambda"]
  fn --> lib["mdoc builder library 0.2.0"]
  fn -- "kms:Sign (DIGEST)" --> kms
```

## 3. Flows

### 3.1 Flag on, success

```mermaid
sequenceDiagram
  participant W as Wallet
  participant C as CRI (CredentialService)
  participant H as SimpleMdocHandler
  participant L as MdocIssuerLambdaClient
  participant F as mdoc-issuer Lambda
  participant K as KMS
  W->>C: POST /credential (access token, proof JWT)
  C->>C: verify tokens, load document, compute expiry
  C->>C: statusListClient.getIndex(expiry)
  C->>H: buildCredential(document, proof, status)
  H->>H: certificate = CertificateProvider (S3)
  H->>L: build request (schemaVersion 1)
  L->>F: invoke (RequestResponse)
  F->>F: schemaVersion, JSON Schema, date/base64 checks
  F->>F: buildMdoc (validate, MSO, digests)
  F->>K: Sign (DIGEST, ECDSA_SHA_256)
  K-->>F: DER signature
  F->>F: DER to 64 byte r||s, assemble
  F-->>L: status OK, credential (Base64URL)
  L-->>H: credential
  H-->>C: credential
  C->>C: save stored credential
  C-->>W: credential + notification id
```

### 3.2 Retry (throttling or timeout), `03` section 7.2

The first attempt fails with a Lambda throttle (429), a client or Lambda timeout, or a response with `retryable: true`. After 250 ms plus up to 100 ms jitter the same request is sent once more. If the second attempt fails, `MdocException` is thrown and `CredentialService` returns the usual `CredentialServiceException`. The retry is safe because the call has no side effect except a KMS `Sign` request.

### 3.3 Non-retryable failure

Validation errors (`INVALID_REQUEST`, `VALIDATION_FAILED`, `UNSUPPORTED_DOC_TYPE`), `SCHEMA_VERSION_UNSUPPORTED`, `SIGNING_ACCESS_DENIED`, `SIGNING_FAILED`, `INTERNAL_ERROR`, an unparsable or schema-invalid response, a Lambda `FunctionError` other than a timeout, and an IAM `AccessDeniedException` on the invoke itself: no retry. `MdocException` is thrown straight away.

### 3.4 Flag off

`SimpleMdocHandler` uses the Java builder with no Lambda call. Nothing about the Lambda is required to exist, and no Lambda client is created.

## 4. The feature flag

| Item | Decision |
|---|---|
| Name and form | `MDOC_ISSUER_LAMBDA_ENABLED`, a boolean read at startup (D1, D15). `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` is required when it is true. The CRI fails to start if the flag is on and the ARN is missing, so a misconfiguration shows at deploy, not on the first request |
| Where it lives | CRI CloudFormation template: an entry in the per-environment mapping, passed as a container environment variable (D19). Changing it needs a CRI deployment |
| Scope | One flag for `SIMPLE_MDOC` only. No per-request toggle, no per-user toggle, no percentage rollout |
| Wiring | `ServicesFactory` creates the handler with the Lambda client when the flag is on, otherwise with the existing Java builder. Both implement the same small interface, so `SimpleMdocHandler` and `CredentialService` do not branch on the flag |
| Defaults | `false` in `ConfigurationService` (local, CI, integration tests, any environment without the variable). Locally a developer turns it on with `MDOC_ISSUER_LAMBDA_ENABLED=true` and a local Lambda server (`07` section 7, D21) |

Per environment, over time (the template mapping is edited at each step):

| Environment | Initial | After its smoke check passes |
|---|---|---|
| dev | `false` | `true` |
| build | `false` | `true` |
| staging | `false` | `true` |
| integration | `false` | `true` |

Order of flipping: dev, then build, then staging, then integration, following the pipeline chain (D19). There is no production environment in the infra repo today (only these four), so nothing is planned for it.

## 5. Failure model

| Failure | Detected by | Effect on the user | What recovers |
|---|---|---|---|
| Lambda throttled, timed out or signing throttled | CRI client, `retryable` response | One retry, then `CredentialServiceException` | The user retries the issuance. Reserved concurrency 10 (D19) is far above the CRI's likely load (a single ECS task, no desired count or autoscaling set in the template) |
| Request invalid (bad date, bad Base64, field too long, non-Latin-1 text) | Lambda | `CredentialServiceException`, no retry | A data fix in the document store. Note this is a behaviour change from Java for some inputs (stricter, D7) |
| Schema version mismatch | Lambda | `CredentialServiceException`, no retry | Deploy in the right order (`03` section 3), or flip the flag off |
| KMS access denied, key disabled, cert and key mismatch | Lambda or wallet | `CredentialServiceException` (denied), or an invalid credential (mismatch, undetected unless OQ-4.3 is built) | Fix the grant (`04` section 8), or flip the flag off |
| Lambda not deployed or wrong name | CRI invoke (`ResourceNotFoundException`) | `CredentialServiceException` | Deploy it, or flip the flag off |
| Network path missing (endpoint, security group) | CRI or Lambda timeouts | After one retry, `CredentialServiceException` | Fix the endpoint or the group (`06` U6) |
| Status list index wasted | Failed build after `getIndex` | None visible. One unused index per failed attempt | Accepted (08 section 2.5). The Java builder has the same property when signing or S3 fails after the index call. The retry reuses the same index because the index is allocated once, before the Lambda call |
| Time skew between `expiry` (status list) and `validUntil` (credential) | Not detected | A few seconds of difference between the two, a little larger than with Java because of the network call and a possible retry | Accepted (08 section 2.5) |

Rules (D10): no automatic fallback to the Java builder. A silent fallback would hide Lambda faults and produce credentials with different bytes. Rollback is the flag, and it needs a CRI deployment (D19). While the flag is on and the Lambda is broken, `SIMPLE_MDOC` issuance fails for everyone, until the flag is flipped back. That is a known and accepted property of this design, and it only affects the example CRI's SIMPLE_MDOC type, not MDL or the JWT credentials.

Data and idempotency: the call is stateless. The Lambda stores nothing, so a duplicate invoke leaves no state behind. The credential differs between calls (salts, digest IDs and signature), which is normal.

Time budget on the issue path (`03` section 7.1): worst case about 14.4 s for the Lambda attempts plus the status list call (up to its 5 s client timeout) and the S3 certificate read. The ALB idle timeout is 60 s (`deploy/template.yaml`). The wallet's own timeout is not in this repository, and the user chose to ignore it (OQ-4.5).

## 6. Security and data handling

- The request carries personal data and a signed credential. It travels from the ECS task to the Lambda API through the `lambda` VPC interface endpoint, authenticated with IAM, over TLS, inside the same account. It never leaves AWS.
- Nothing from the request is logged (`03` section 9). The response, including the credential, is not logged.
- The Lambda has no S3, no SSM and no secrets access. Its only data permission is `kms:Sign` on one key (`04` section 5).
- Least privilege on the caller: the CRI task role may invoke only `mdoc-issuer-<environment>` in its own account.
- The only trust boundary change is that the signing call now comes from the Lambda role. Cross-account access for dev and staging is described in `04`.

## 7. Observability (no alarms, D20)

The Lambda gets no alarms and no dashboards. What is available to people investigating:

| Source | Content |
|---|---|
| Lambda logs `/aws/lambda/mdoc-issuer-<environment>` (JSON, retention 3 days in dev and 30 elsewhere) | Per request: `schemaVersion`, status, `error.code`, retryable flag, attempt count where the Lambda knows it, durations, payload sizes, field paths of violations, KMS error name. No request values |
| X-Ray (`Tracing: Active`) | Trace of the Lambda invocation including the KMS call |
| Default Lambda metrics | Invocations, errors, throttles and duration exist in CloudWatch, with no alarm on them |
| CRI logs | `error.code`, `retryable`, attempt number, and the Lambda `RequestId` from the invoke response, which is the same ID as the Lambda log's request ID, so a failure can be traced across the two logs |
| CloudTrail in the key account | `kms:Sign` by `mdoc-issuer-<environment>-lambda-role`, including AccessDenied errors |
| Rollout smoke check | `07-testing-strategy.md` section 8 |

Nothing notifies anyone automatically. Detection of a failure relies on the rollout checks and on users or the pipeline reporting it.

## 8. Rollout and rollback

Prerequisites (all environments): the grants are deployed (`04` section 7), the Lambda is deployed in the account, and the CRI template change is deployed with the flag `false`.

| Step | Environment | Action | Exit criteria |
|---|---|---|---|
| 1 | dev | Direct-invoke smoke check of the Lambda (`07` section 8.1) | Credential returned and verifies. CloudTrail shows `Sign` by the Lambda role |
| 2 | dev | Set the dev flag to `true` in the CRI template mapping and deploy the CRI. Issue a `SIMPLE_MDOC` through the normal journey (`07` section 8.2) | Credential accepted by the wallet. No error in the Lambda or CRI logs |
| 3 | build | Repeat steps 1 and 2 | Same |
| 4 | staging | Repeat (the dev account's key lives in build, so the grant for staging is the other cross-account case) | Same |
| 5 | integration | Repeat (same-account key) | Same |

Rollback in any environment: set the flag to `false` in the CRI template and deploy (D19). The Java builder then runs on the existing grants (`04` section 5.4), which this work does not change. The Lambda, the new key policy statement and the CRI invoke grant can stay in place. If a CRI deployment is not possible in time, the interim mitigation is to accept the failures, because there is no runtime switch (decided, D19).

If the Lambda needs an urgent fix, deploy a fixed Lambda through its pipeline (or `dev-deploy.yml` for dev). The CRI does not change.

Version changes: follow the order in `03` section 3 (Lambda first, supporting N and N+1, then the CRI) and the library cutover in `12` section 8.

## 9. Out of scope

`MOBILE_DRIVING_LICENCE`; the Dynatrace layer, dashboards and alarms; any change to the status list service, the document store or the wallet; the Java removal of `keyAuthorizations`; a runtime flag; production environments.

## 10. Open items from this task

(Numbering continues in `07-testing-strategy.md` section 11, OQ-8.1 to OQ-8.6.)

| ID | Item | Recommendation | Owner | Blocks |
|---|---|---|---|---|
| OQ-8.7 | Name of the Java client class and the interface it shares with the Java builder (`MdocIssuerLambdaClient` is a working name) | Settle in the Java implementation phase | Implementer | Java phase |
| OQ-8.8 | Fail startup when the flag is on and the ARN is missing | Yes (section 4) | User | Java config |
| OQ-8.9 | Order and timing of environment flips and who triggers the CRI deployments | Per section 8, no scheduling beyond that | User | Rollout |
