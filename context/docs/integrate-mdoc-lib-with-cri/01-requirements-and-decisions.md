# 01 Requirements and decisions

Status: Reviewed (Task 11). Decisions D1 to D12 were fixed inputs, validated against the repositories in Tasks 2 to 8. D13 to D21 were taken by the user during the design. If an investigation contradicts a decision it is marked "needs decision" here and in `10-risks-and-open-questions.md`. It is never changed silently.
Depends on checklist results: yes. Several decisions rest on facts that only AWS can confirm (see "Validation status" and `09-aws-verification-checklist.md`).

## 1. Purpose

Build a Node.js Lambda that wraps `@govuk-one-login/mobile-wallet-mdoc-builder` and builds `SIMPLE_MDOC` credentials for the Java example credential issuer (CRI, `example-credential-issuer`). The CRI calls the Lambda instead of building the mdoc in Java. This folder is the solution design only. No Lambda, Java or infrastructure code is written as part of it.

## 2. Scope and non-scope

In scope:
- `SIMPLE_MDOC` credentials, behind one boolean feature flag. The Java builder is the off-state.
- A new SAM project in this repo, a new pipeline `wallet-mdoc-issuer-pipeline`, rollout dev first, then build, staging and integration.
- Cross-account KMS signing access, CI/CD and tooling, testing strategy, failure model.
- A way to develop against a local checkout of the mdoc builder library (see `12-local-library-install.md`).

Out of scope:
- `MOBILE_DRIVING_LICENCE`. It stays on the Java builder. The `age_over_x` and address-join logic in the earlier context file applies only to it.
- The Dynatrace layer. It is skipped and not designed.
- Any automatic fallback from the Lambda to the Java builder at runtime.
- Writing Lambda, Java or infra code. Changes to other repos.

## 3. Requirements (from the interview)

| ID | Requirement |
|----|-------------|
| R1 | Design quality bar: implementation-ready. Decisions with reasons, exact interfaces (request/response schema, env vars, IAM statements, key-policy changes, tfvars entries, CI/CD and tooling), every unknown resolved or recorded as an owned open question, and a dependency-ordered outline of later phases. |
| R2 | Investigation is repo-only. Anything needing a live AWS account becomes an item in `09-aws-verification-checklist.md` with the exact command and expected result. The agent runs no AWS commands. |
| R3 | Existing decisions are validated against the code, never silently changed. |
| R4 | CI/CD and tooling mirror `document-signing-certificate-issuer` (the pipeline shape; the test tooling follows the mdoc builder library and uses Vitest, D16): PR-check and push-to-main workflows, the `quality-gate.manifest.json` entry, `sonar-project.properties`, `dependabot.yml`, CODEOWNERS, `.pre-commit-config.yaml`, `cog.toml`, conventional-commit scopes. Every file to add or change is documented. |
| R5 | Contract: Java sends the raw SimpleDocument JSON (snake_case, dd-MM-yyyy dates, base64 portrait) plus build context and a `schemaVersion` field. Context is docType, device public key (base64 SPKI), signing certificate (base64 DER), KMS key ARN, status list index and URI, `credentialTtlSeconds`. The Lambda owns all mdoc mapping. The design says where the schema lives and how a version mismatch fails. |
| R6 | CRI-to-Lambda identity: a fixed, documented function name per environment. The CRI template builds the ARN from name, region and account. No cross-stack Export/ImportValue. "The names agree in both templates" is an invariant to check. |
| R7 | Failure handling: no fallback to the Java builder. One bounded retry on throttling or timeouts only, then fail with `CredentialServiceException`. Validation errors never retry. Explicit timeout and retry values are stated. |
| R8 | Out of scope: Dynatrace layer, `MOBILE_DRIVING_LICENCE`. |
| R9 | During development the Lambda installs the library from the local checkout, not npm. Guardrails keep this out of main. Cutover to the published package is designed (Task 3A). |
| R10 | Delivery: a docs folder with several files, a separate fillable AWS checklist, each step ending with a review stop and a suggested commit message. The agent makes no commits. |

## 4. Decision register

Each decision has a reason. "Validation" says whether it has been checked against code yet.

| ID | Decision | Reason | Validation |
|----|----------|--------|------------|
| D1 | `SIMPLE_MDOC` only, behind one boolean flag (e.g. `MDOC_ISSUER_LAMBDA_ENABLED`). The Java builder remains the off-state. | Smallest slice that proves the integration. Lets the CRI roll back by configuration. MDL needs library features not yet matched (see D7 and the earlier context file). | Validated in Tasks 2 and 8 (call path in `08` 2.1, flag design in `02` 4) |
| D2 | CRI calls the Lambda directly with the AWS SDK `LambdaClient`. `WalletBEECSTaskRole` gets `lambda:InvokeFunction`. No API Gateway. | Service-to-service call inside AWS. Avoids an extra hop, auth layer and public endpoint. | Validated in Tasks 6 and 7 (statement in `04` 5.3). Live IAM and endpoints unverified (CL-K13, CL-N01) |
| D3 | The Lambda signs with KMS (`kms:Sign` only): SHA-256 of the toBeSigned bytes, KMS Sign with `MessageType.DIGEST` and `ECDSA_SHA_256`, DER converted to 64-byte r\|\|s. Java reads the certificate via `CertificateProvider` and sends it. The Lambda has no S3 access. | Matches how Java signs today. DIGEST avoids the 4096-byte limit of RAW, which the MSO can exceed. Least privilege: no bucket access. | Validated in Task 2 (`COSESigner` hashes with SHA-256, signs `DIGEST`, converts DER to P1363, `08` 2.3 E23). KMS grants unverified (CL-K11, CL-K12) |
| D4 | Fixed Lambda `RoleName` per environment. The build-account doc-sign key policy allows it via an `aws:PrincipalArn` condition with the dev and staging account roots as principals. The `doc-sign-cert` stack in build needs one redeploy. This differs from the existing pattern that hardcodes ECS task role ARNs with random suffixes. | A fixed name is predictable, so the key policy needs no per-deploy suffix. Avoids a deployment ordering dependency on role creation. | Kept (D19). Feasibility unverified: pipeline capability and boundary (CL-P01, CL-P02, CL-P04). Fallback in `06` 7.1 if they fail (`10` R-01) |
| D5 | New SAM project directory in this repo. New pipeline `wallet-mdoc-issuer-pipeline`. Entries in dev, build, staging and integration `sam-pipelines.tfvars`. Dev doesn't promote. Build promotes to staging and integration. Staging `allowed_services` needs `Lambda` added. | Follows the existing service layout and promotion model. | Checked in Task 6 against the tfvars. Promotion topology decided as the chain build to staging to integration, as the CRI (`06` I1, D19). The pipeline name became `wallet-mdoc-issuer-pipeline` (D15) |
| D6 | Runtime `nodejs26.x`, arm64, following the `document-signing-certificate-issuer` layout (esbuild, VPC config, code signing, permissions boundary). Dynatrace layer excluded. | Consistency with the existing Node Lambda. The library requires Node >=22. | Tooling checked in Task 5: SAM CLI needs 1.173.0 or later, 1.174.1 chosen (D17). Region availability and the Node 26 toolchain unverified (`10` R-04, R-14) |
| D7 | Accepted deviations from Java output: Latin-1 only strings (1 to 150 chars), `keyAuthorizations` omitted from `deviceKeyInfo` (Java will remove it separately), stricter validity validation (`validUntil` must be in the future). | These are library behaviours. Java's `keyAuthorizations` removal was reverted on 2026-11-12 and is not currently in flight. | Validated in Tasks 2 and 3. The `keyAuthorizations` item does not hold for the pinned library `0.2.0`, which still emits it (D18). Latin-1 and validity items hold |
| D8 | A structural equivalence test against the Java output is a NICE-TO-HAVE, LOWER PRIORITY item. It is not a gate before the dev rollout and does not block any phase. It replaces the original byte-comparison gate (user decisions after Task 2). If built, it is a long-lived contract test: shared fixtures, a Java test and a Lambda test both checking a committed normalised expected form, and it decodes outputs, unwraps tag 24 items and the MSO, normalises known differences, and verifies digests and the signature. Byte-level matching is dropped. | Task 2 showed exact byte equality is impossible (MSO key order, digest IDs, namespace and digest order, randomised signatures). Structural matching proves the same claims, but the user ranked it below the core integration. | Decided (user). Outline in `08-investigations.md` 2.6. Full design in Task 8 as an optional section. Without it, equivalence rests on the library's own tests, the dev smoke check and manual review of the 2.3 table |
| D9 | During development the library is installed from the local checkout, with a guard preventing local references reaching main (Task 3A). Pipeline deployments use the published, pinned npm version. | Library changes can be tried without publishing, library PRs or pipeline runs. Pipelines cannot see a laptop path. | Design in Task 3A |
| D10 | No automatic fallback to the Java builder. One bounded retry on throttling or timeouts only, then `CredentialServiceException`. Validation errors never retry. (From R7.) | A silent fallback would hide Lambda faults and produce credentials with different bytes. Rollback is the flag. | Values defined in Task 4 |
| D11 | CRI-to-Lambda identity is a fixed function name per environment. The CRI template constructs the ARN. No Export/ImportValue. (From R6.) | Avoids coupling stack deploy order between two pipelines. | Invariant checked in Task 6 |
| D12 | Contract carries a `schemaVersion`. The Lambda owns all mdoc mapping (namespaces, FullDate tagging, byte decoding). (From R5.) | Keeps Java thin and the mdoc logic in one place. | Design in Task 4 |
| D13 | A manual `sam deploy` of a locally built Lambda to the dev account is allowed, with the rules in `12-local-library-install.md` 5a. It is never allowed for build, staging or integration. | The user wants to try local library changes in a real dev environment without a library release or a pipeline run. | Decided (user, closes OQ-12.1). Feasibility (code signing, deploy permissions, pipeline-owned stack) unverified, goes to the AWS checklist |
| D14 | Contract choices from Task 4: `credentialTtlSeconds` 1 to 315,360,000; no signing key ARN allowlist in the Lambda (IAM only); post-sign signature verification is nice to have and low priority; no dedicated latency measurement task; the wallet's client timeout is ignored; the retry rule is throttling and timeouts only (no retry of Lambda 5xx); contract field and variable names as in `03-lambda-contract.md`. | Keeps the first implementation small and in line with R7. | Decided (user). Details in `03-lambda-contract.md` section 10 |
| D15 | The Lambda is named `mdoc-issuer`, so it does not overlap with the library name `mobile-wallet-mdoc-builder`. This applies to the SAM project directory `mdoc-issuer/`, the pipeline `wallet-mdoc-issuer-pipeline` (renamed from `wallet-mdoc-builder-pipeline` in D5), the function name pattern `mdoc-issuer-<environment>` (final values in Task 6), the flag `MDOC_ISSUER_LAMBDA_ENABLED` and the env var `MDOC_ISSUER_LAMBDA_FUNCTION_ARN`. The response field `meta.builderVersion` became `meta.issuerVersion`. Names of the library and its npm package are unchanged. | Avoids confusion between the service that issues credentials and the library it uses. | Decided (user) |
| D16 | The Lambda uses Vitest (with the v8 coverage provider) instead of Jest. This is a deliberate deviation from `document-signing-certificate-issuer` (DSC), accepted by the user. For the rest of the test, lint and TypeScript setup, and for the implementation style (barrel modules, co-located tests, TDD), the mdoc builder library repo is the guide, not DSC. The CI/CD pipeline shape still mirrors DSC (R4). | The library already uses Vitest and its conventions, so the two repos share one test tooling, and Vitest is ESM native. | Decided (user). Details in `05-cicd-and-tooling.md` C13, C15 and section 4. Coverage threshold and Prettier style are proposed in OQ-5.9 |
| D17 | CI/CD choices from Task 5: the new `quality-gate.manifest.json` entry points at the correct existing workflow files and job ids; a PR-time `sam validate` and `sam build` job runs on Node 26; CI runs lint and typecheck as well as format, tests, Sonar and Checkov; Dependabot ignores minor and major updates of the library; the SAM CLI for the new jobs is the newest stable release, `1.174.1`; the library's 100% coverage threshold and Prettier defaults are adopted for the Lambda. | Catches Node 26 and tooling problems before main, keeps credential output from changing through an automatic library bump, and follows the library conventions (D16). | Decided (user). Details in `05-cicd-and-tooling.md` section 11 |
| D18 | Library version: the Lambda pins the published `@govuk-one-login/mobile-wallet-mdoc-builder` `0.2.0` exactly now, and is bumped to a later release once one containing the local HEAD changes is published (OQ-3.1 option c). Until then the credential includes `keyAuthorizations` in `deviceKeyInfo`, as the Java builder does today, which differs from the omission accepted in D7. | Matches current Java output (the Java removal was reverted on 2026-11-12), needs no unpublished code, and keeps pipelines on a published version (D9). | Decided (user). Cutover steps in `12-local-library-install.md` section 8 |
| D19 | Infrastructure choices from Task 6: promotion is a chain, build to staging to integration, as the CRI; D4's fixed role name is kept (to be checked against the pipeline capabilities and the permissions boundary, U1 and U2); names approved (`wallet-mdoc-issuer-pipeline`, `wallet-mdoc-issuer`, `mdoc-issuer`, function `mdoc-issuer-<environment>`, role `mdoc-issuer-<environment>-lambda-role`); reserved concurrency 10 in every environment; log retention 3 days in dev and 30 days elsewhere; the CRI flag lives in the CRI CloudFormation template and a redeployment to flip it is acceptable; `AutoPublishAlias: live` with the CRI invoking the unqualified function ARN. | Keeps the Lambda and the CRI on the same path through the accounts, and keeps the design simple. | Decided (user). Details in `06-infrastructure-and-deployment.md` sections 4, 5 and 11. `allowed_services` (OQ-6.5) is still open |
| D20 | Access design choices from Task 7: the new key policy statement carries no extra condition keys beyond the `aws:PrincipalArn` role condition; moving the existing ECS statements to the root-plus-condition pattern is out of scope; the Lambda needs no alarms. | Keeps the statement simple and the same shape as the Java statements. | Decided (user). The Lambda gets no alarms (user): no CloudWatch alarms, no dashboards, no SNS or Slack wiring. `04` section 10 records the current CRI alarms and audits for information |
| D21 | Testing and local development choices from Task 8: the first implementation includes the self-verification test (the Lambda decodes and verifies its own credential, independent of Java) and the `verify:credential` script; developers must be able to run the CRI locally with the flag on, through a local Lambda server in `mdoc-issuer/local/` (with `sam local start-lambda` optional); no SIMPLE_MDOC row in the Java integration matrix; who runs the smoke checks is out of scope; the local Lambda server includes the optional fault switches (low priority); no flag-on profile in the integration-tests compose. | Gives a fast local loop and a correctness test of the signing path that does not depend on the Java builder. | Decided (user). Details in `07-testing-strategy.md` sections 4, 7 and 11 |

## 5. Validation status

Checked in the repositories (Tasks 2 to 8): the Java call path and encodings (`08` 2), the library interface and its published 0.2.0 behaviour (`08` 3), CI/CD and the Node 26 tooling (`05`), the infra repo and deployment mechanics (`06`), cross-account grants (`04`), the failure model and tests (`02`, `07`).

Unverified facts the decisions still depend on (all in the checklist and the register, `09` and `10`):
- `nodejs26.x` availability in `eu-west-2` and the Node 26 toolchain (D6; R-04, R-14).
- Whether the pipeline permits named IAM resources and the permissions boundary allows a fixed role name (D4; R-01).
- Whether cross-account `kms:Sign` is allowed by the organisation policies, boundary and endpoint policies in dev and staging (D3, D4; R-03).
- Lambda and KMS interface endpoints in all four accounts (the shared `terraform.tfvars` enables them; live state unchecked; R-05).
- The content of the private pipeline template and the platform audit hooks (R-01, R-09). They can be read from a deployed account (CL-P02, CL-A01).

## 6. Glossary

| Term | Meaning |
|------|---------|
| CRI | Credential issuer. Here, the Java service `example-credential-issuer`. |
| mdoc | ISO 18013-5 mobile document, CBOR encoded and COSE_Sign1 signed. |
| MSO | MobileSecurityObject. The signed structure holding digests, device key info and validity. |
| SimpleDocument | The CRI document model for `SIMPLE_MDOC` (ISO namespace fields plus `type_of_fish`, `number_of_fishing_rods`). |
| SPKI | SubjectPublicKeyInfo, the DER encoding of a public key. Used for the device key. |
| DER / r\|\|s | DER is the ASN.1 signature KMS returns. r\|\|s is the 64-byte raw (P1363) form COSE needs. |
| FullDate | CBOR tag 1004, a date string `YYYY-MM-DD`. |
| Status list | Token status list. The CRI allocates an index and URI embedded in the credential. |
| KMS key (doc-sign) | The asymmetric key in the build account used to sign mdocs. |
| SAM pipeline | Pipeline defined in the infra repo's `sam-pipelines` stack that builds and deploys a SAM application. |
| Build / dev / staging / integration | The AWS environments. Dev, build and staging share the build-account key and bucket (899032468188). Integration has its own (228170791542). |
| Local library install | Consuming the mdoc builder from the local checkout during development (doc 12). |

## 7. Repo and path map

| Repo | Local path | Relevant content |
|------|-----------|------------------|
| CRI repo (this repo) | `/Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer` | `example-credential-issuer` (Java CRI), `document-signing-certificate-issuer` (Node Lambda pattern to mirror), `document-builder` (separate Node service, not the target), `platform-ca`, `test-harness`, `.github/workflows`, `quality-gate.manifest.json`, `cog.toml`, `.pre-commit-config.yaml`, `context/` |
| mdoc builder library | `/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder` | `README.md`, `docs/validation-rules.md`, `docs/component-architecture.md`, `src`, `package.json` (name `@govuk-one-login/mobile-wallet-mdoc-builder`, version 0.2.0 at time of writing, `engines.node` >=22, ESM with CJS `main` in `dist`) |
| Infra repo | `/Users/schoubey/repositories/gds/mobile-wallet-onboarding-products-infra` | `terraform/env/<env>/sam-pipelines.tfvars`, `terraform/stacks/sam-pipelines`, `terraform/stacks/base-stacks`. Note: `grep_search` does not reach this repo. Use `read_file` and `list_directory` with absolute paths. |

Key files in the CRI repo:
- Java path: `example-credential-issuer/src/main/java/uk/gov/di/mobile/wallet/cri/credential/CredentialService.java`
- Earlier context: `context/integrate-cri-with-mdoc-builder-context-building.md`
- Plan: `context/docs/cri-mdoc-builder-solution-design-plan.md`

## 8. Where files go

All design output lives in `context/docs/integrate-mdoc-lib-with-cri/`. Nothing is written outside `context/docs/`.
