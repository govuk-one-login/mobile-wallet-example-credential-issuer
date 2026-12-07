# Implementation Plan: CRI x mdoc builder PoC

> NO COMMITS. The executing agent must NOT run `git commit`, `git add`, `git push`, `git stash`, `git reset` or any command that changes git state. Suggested commit messages are text shown to the user only. Read-only git commands are allowed.

## Problem statement
Prove that the Java example CRI (`example-credential-issuer`) can hand a SIMPLE_MDOC document structure to a Node Lambda wrapping `@govuk-one-login/mobile-wallet-mdoc-builder` and get back a valid, signed mdoc credential. Stage 1 runs locally. Stage 2 is a manual deploy to dev. Stage 1 first, Stage 2 after Stage 1 is signed off. Keep it simple: no bells and whistles.

## Context to read first
- Earlier (heavier) design: `context/docs/integrate-mdoc-lib-with-cri/` (decisions D1 to D21 in `01-requirements-and-decisions.md`, tooling in `05-cicd-and-tooling.md`, local library install in `12-local-library-install.md`, contract in `03-lambda-contract.md`) and `context/docs/cri-mdoc-builder-solution-design-plan.md`. This PoC takes the decisions below from it and drops everything else (schemaVersion, JSON Schema, typed error codes, retries, pipelines, Terraform, cross-account hardening, CI workflow changes).
- Library: /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder (README.md, AGENTS.md, package.json, vitest.config.ts, eslint.config.js, tsconfig.json, docs/validation-rules.md). It is the guide for tooling, code style and TDD.
- Deployment pattern reference (a pattern to adapt, NOT gospel): `document-signing-certificate-issuer/template.yaml`.
- Java: `example-credential-issuer/src/main/java/uk/gov/di/mobile/wallet/cri/` (`credential/CredentialHandlerFactory.java`, `credential/mdoc/simple_mdoc/SimpleMdocHandler.java`, `credential/mdoc/MdocCredentialBuilder.java`, `ServicesFactory.java`, `services/ConfigurationService.java`, `services/signing/KmsService.java`, `services/object_storage/S3Service.java`, `services/certificate/CertificateProvider.java`, `util/ArnUtil.java`).
- Local dev: `example-credential-issuer/docker-compose.yml` (Floci S3/DynamoDB on 4560, local-kms on 4559) and `localAws/provision.sh` (signing cert at `sign/1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4/certificate.pem`; key `1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4` seeded in local-kms).

## Requirements (decided with the user)
- Stage 1 covers the full path: Java CRI calls the Lambda through the AWS SDK `LambdaClient`; the Lambda runs under `sam local start-lambda` and signs with local-kms; a credential is issued end to end.
- Minimal contract. Request `{ document, context }`; response `{ credential }` or `{ error: { message, violations? } }`. No `schemaVersion`, no JSON Schema, no typed error codes, no retry logic. Use the v1 field names from `03-lambda-contract.md` so the full contract can be restored later:
  - `document`: raw SimpleDocument JSON exactly as stored (snake_case: family_name, given_name, portrait (standard base64), birth_date, issue_date, expiry_date (dd-MM-yyyy), issuing_country, document_number, type_of_fish, number_of_fishing_rods).
  - `context`: docType, deviceKey (base64 SPKI DER), signingCertificate (base64 X.509 DER), signingKeyArn, statusList {idx, uri}, credentialTtlSeconds.
- The Lambda owns all mdoc mapping: namespaces, FullDate (tag 1004) on date fields built at UTC midnight, portrait base64 to bytes, `validUntil = now + credentialTtlSeconds`. Java sends raw data and context only.
- Signing: Lambda SHA-256 hashes the toBeSigned bytes, calls KMS `Sign` with `MessageType=DIGEST`, `ECDSA_SHA_256`, converts the DER signature to raw 64-byte r||s (matches how Java signs today). Java reads the cert via `CertificateProvider` and sends it; Lambda needs no S3 access.
- Library: published `@govuk-one-login/mobile-wallet-mdoc-builder`, pinned EXACTLY at `0.2.0` (decision D18). Backup: local checkout installed with `npm install --no-save --ignore-scripts` as in `12-local-library-install.md` (the local HEAD is 31 commits ahead and its output differs, e.g. keyAuthorizations).
- Java switch: a NEW handler class `SimpleMdocLambdaHandler` chosen in `CredentialHandlerFactory` by flag `MDOC_ISSUER_LAMBDA_ENABLED` (default false). Existing `SimpleMdocHandler` stays as the off state. No fallback if the Lambda call fails; the flag is the way back.
- "Works" means a script/test decodes the returned credential, checks docType, namespaces, values and status list, and verifies the COSE signature against the certificate (Floci cert / x5chain). A structural comparison with the Java builder is out of scope for the PoC.
- Out of scope: MOBILE_DRIVING_LICENCE, Dynatrace layer, retries, schemaVersion, pipelines, tfvars, promotion to other environments, CI workflow/quality-gate/dependabot changes, the byte/structural comparison with Java.

## Tooling already decided (apply these; do not re-litigate)
- Name/location: `mdoc-issuer/` at the repo root (D15).
- Tests: Vitest 5 with `@vitest/coverage-v8`, NOT Jest (D16). Use `aws-sdk-client-mock` with `aws-sdk-client-mock-vitest`. Install the LATEST 5.1.x for both `vitest` and `@vitest/coverage-v8` (exact 5.1.1 pins failed on npm 10.9.8, see `05-cicd-and-tooling.md` C15).
- Code style, lint, TS config, test layout: follow the library repo, not DSC. ESLint flat config with typescript-eslint `strictTypeChecked`, `tsconfig.json` (strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, isolatedModules, moduleResolution bundler), Prettier defaults with a `.prettierignore` (add `.aws-sam/` and `coverage/`), TypeScript pinned exactly (6.0.3 as the library), 100% coverage thresholds, `verify` script = lint + format:check + typecheck + test. Modules under `src/<module>/` each with a barrel `index.ts`; co-located `<file>.test.ts`; `<file>.encoding.test.ts` where the real library is exercised; consumers import from barrels only; AWS SDK clients wrapped behind ONE adapter module so SDK types do not leak (as the library wraps cbor2). Self-documenting code, minimal comments.
- Runtime `nodejs26.x`, arm64. `.nvmrc` = `26`. `package.json` `engines.node` = `>=22.12.0` (so a laptop on Node 22.12+ works with `engine-strict=true`; do not copy DSC's `>=22 <23` or `.nvmrc` `lts/jod`). `.npmrc`: `engine-strict=true`, `ignore-scripts=true`, `minReleaseAge=7d`. Install with `--ignore-scripts`.
- SAM CLI >= 1.173.0 (target 1.174.1; 1.166.2 failed on `nodejs26.x`). Do NOT use `sam validate --lint` (cfn-lint rejects `nodejs26.x`).
- Esbuild settings as DSC: `BuildMethod: esbuild`, `Minify: true`, `Target: es2020`, `MainFields: module,main`, EntryPoints the handler.
- The earlier design (D21) planned a custom local Lambda server; for this PoC the user chose `sam local start-lambda`. Do not build a custom server unless Task 0 item 3 shows the nodejs26 Lambda image is unavailable (then raise it with the user).

## Rules for every task
- TDD per the library `AGENTS.md`: write the tests FIRST (they describe the behaviour), then implement, then run the verify gate ONCE at the end of the cycle. Gate for `mdoc-issuer/`: `npm run verify`. Gate for the CRI: `./gradlew spotlessApply build` (Java 17 via `.sdkmanrc`; JUnit 6 and Mockito are already used).
- Stop at the end of EVERY task for human review. Show the suggested conventional commit message. Do not start the next task until the user says to continue.
- Never commit (see top). Never bypass hooks.
- No PII (names, DOB, document number, portrait, device key, certificate, credential) in logs or error messages; add a sentinel-value test that proves it.
- Do not run AWS commands against real accounts. Do not echo secrets. Do not read or print `.env` contents.
- Clean up any temporary files created during verification.

## Task 0: Tooling check and install (performed by a HUMAN; the agent only writes the checklist)
The agent writes `mdoc-issuer/docs/tooling-checklist.md` (create the directory) from the table below, then STOPS. The human installs and verifies each item and pastes the outputs back for confirmation. The agent does not run installs.

| # | Tool | Needed because | Verify with | Expected |
|---|---|---|---|---|
| 1 | Node 26 (nvm or fnm) and its bundled npm | Lambda runtime is nodejs26.x; `.nvmrc` is 26 | `node -v && npm -v` | v26.x |
| 2 | SAM CLI 1.174.1 (at least 1.173.0) | Older versions reject `nodejs26.x` in `sam build` | `sam --version` | 1.173.0 or later |
| 3 | Docker running, plus the nodejs26 Lambda image (name UNVERIFIED, try `public.ecr.aws/lambda/nodejs:26-arm64`) | `sam local start-lambda` runs the function in a container | `docker pull public.ecr.aws/lambda/nodejs:26-arm64` | Pull succeeds. If it fails, record as a blocker for Task 3 and raise with the user |
| 4 | AWS CLI v2 | `aws lambda invoke --endpoint-url http://localhost:3001` | `aws --version` | v2.x |
| 5 | Local emulators | Provide signing key and certificate | `docker compose up -d` in `example-credential-issuer`; ports 4559 and 4560 | Containers healthy |
| 6 | Container-to-host networking | Lambda container must reach local-kms on the host | `docker run --rm alpine wget -qO- http://host.docker.internal:4559/` | Connects (any HTTP response) |
| 7 | JDK 17 and Gradle (SDKMAN, `.sdkmanrc` = java 17.0.9-amzn, gradle 8.8) | Tasks 4 to 6 | `java -version` | 17 |
| 8 | pre-commit | Hooks as in the library (eslint/prettier/typecheck on commit, tests on push) | `pre-commit --version` | Installed |
| 9 | Library checkout (only for the backup option) | /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder built with `npm ci && npm run build` | `ls dist/` | Built |

Stage 2 tooling (checked in Task 7, not needed for Stage 1): AWS CLI SSO access to dev; `nodejs26.x` availability in eu-west-2; whether code signing blocks a manual deploy; Checkov (optional).
Demo: a checklist the human has completed and confirmed. STOP.
Suggested commit message (do NOT commit): `docs(mdoc-issuer): add local tooling checklist`

## Task 1: Scaffold `mdoc-issuer/` and the mapping module (tests first)
- Objective: create the project with the library's conventions (not a copy of DSC's Jest setup): `package.json` (name `mdoc-issuer`, private, type module; scripts `test` = `vitest run`, `test:cov` = `vitest run --coverage`, `lint`, `lint:fix`, `format`, `format:check`, `typecheck`, `verify`), `vitest.config.ts` (v8, reporters text+lcov, 100% thresholds), `eslint.config.js`, `tsconfig.json`, `.prettierignore`, `.nvmrc` (26), `.npmrc`, `.gitignore` (`.aws-sam/`, `node_modules/`, `coverage/`, `samconfig.toml`, `*.pem`, `.local-library-info`). Pin the library with `npm install --save-exact --ignore-scripts @govuk-one-login/mobile-wallet-mdoc-builder@0.2.0`.
- First module `src/mapping/` with barrel and pure `toMdocInput(request, now)` (injectable clock).
- Tests first: namespaces and element order match Java `SimpleDocument` (confirm the ISO namespace name `org.iso.18013.5.1` against Java `NamespaceTypes`, and that the SIMPLE_MDOC namespace is the docType `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1`; read Java to confirm before asserting); the three dates map to UTC midnight with `dateFormat: FullDate`; portrait decoded to bytes; `number_of_fishing_rods` is an integer; impossible dates (e.g. 31-02-2024) rejected; `validUntil = now + ttl`. An `*.encoding.test.ts` builds a real mdoc via `buildMdoc` with a fake signer and decodes it.
- Guidance: hand-written validation with clear, non-echoing errors; no schema library in the PoC.
- Demo: `npm run verify` green; a test produces a decodable mdoc from a sample SimpleDocument with a fake signer. Record the Node/npm versions used (first run on Node 26).
- STOP. Suggested commit message (do NOT commit): `feat(mdoc-issuer): scaffold lambda and map simple document to mdoc input`

## Task 2: KMS signer and handler (tests first)
- Objective: `src/signing/` (adapter around `@aws-sdk/client-kms`, SHA-256 digest, `SignCommand` with `MessageType=DIGEST` and `ECDSA_SHA_256`, DER to raw r||s) and `src/handler/` (the Lambda handler, response shapes above). Optional env var `KMS_ENDPOINT` for the local KMS client; region eu-west-2; no SDK retries needed.
- Tests first: DER-to-raw conversion including short r/s needing left padding to 32 bytes; signer sends the digest, key ARN, DIGEST and ECDSA_SHA_256 (aws-sdk-client-mock + aws-sdk-client-mock-vitest); handler returns `{ credential }` on success and `{ error }` for `MdocBuilderError` (with violations as field paths and messages) and signing failures; sentinel test proving no input values appear in responses or logs; self-verification test that generates a P-256 key, signs through a fake adapter and verifies the credential's COSE signature (x5chain leaf cert in unprotected header).
- Logging: use a structured logger (the sibling uses `@aws-lambda-powertools/logger`; adding it is optional for the PoC, justify if added). Never log the event.
- Demo: `npm run verify` green; test shows a credential whose signature verifies against a locally generated key.
- STOP. Suggested commit message (do NOT commit): `feat(mdoc-issuer): add kms signer and lambda handler`

## Task 3: SAM template and local run (tests first)
- Objective: `mdoc-issuer/template.yaml` adapted from the DSC deployment pattern (not copied wholesale): runtime `nodejs26.x`, arm64, function name `mdoc-issuer-<Environment>` (working name), small Timeout and MemorySize, `AutoPublishAlias: live`, JSON logging, a managed log group with retention, `kms:Sign` scoped to the key ARN parameter, esbuild `BuildProperties` (above), parameters `Environment` (dev, build, staging, integration), `CodeSigningConfigArn`, `PermissionsBoundary` (conditions as DSC), checkov skips with comments. NO Dynatrace layer or secrets, no S3/SSM/ACM-PCA policies, no DSC bucket or key. Keep `VpcConfig` (DSC's `VpcStackName` imports) ONLY if it does not break `sam local`; otherwise defer it to Stage 2 and note this in the README.
- Add `local/env.json` (`KMS_ENDPOINT=http://host.docker.internal:4559`), `local/sample-request.json` (use the Floci cert from `localAws/provision.sh`, key ARN `arn:aws:kms:eu-west-2:000000000000:key/1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4`, a P-256 SPKI device key), npm scripts `local:build` (`sam build`), `local:start` (`sam local start-lambda --env-vars local/env.json`) and `verify:credential`.
- Tests first: a Vitest test that `template.yaml` parses and has the expected runtime, handler, architecture and a `kms:Sign` statement scoped to one resource; unit tests (with fixtures) for the `verify:credential` logic: decode base64url CBOR, check docType, namespaces and values, status list, and verify the COSE signature against the x5chain certificate.
- Then run `sam build` and `sam local start-lambda` with docker compose up, invoke with `aws lambda invoke --endpoint-url http://localhost:3001 ...`, run `verify:credential` on the output. (The human may need to run docker/sam commands if the agent cannot; say so.)
- Demo: one command invokes the local Lambda and prints "credential valid" using the seeded local-kms key and the Floci cert.
- STOP. Suggested commit message (do NOT commit): `feat(mdoc-issuer): add sam template and local invocation`

## Task 4: Java Lambda client and handler (JUnit/Mockito tests first)
- Objective: add `software.amazon.awssdk:lambda` to `example-credential-issuer/build.gradle` (BOM version already pinned). Add `MdocIssuerLambdaClient` (invoke, parse response, fail on `error` or `FunctionError`) and `SimpleMdocLambdaHandler implements CredentialHandler` next to `SimpleMdocHandler`. The handler builds the request from `documentStoreRecord.getData()` (raw, unchanged), `proofData.publicKey().getEncoded()` (base64 SPKI), the certificate from `CertificateProvider.getSigningCertificate(ArnUtil.extractKeyId(keyArn))` (base64 DER), the configured signing key ARN, status list idx/uri and `documentStoreRecord.getCredentialTtlSeconds()`.
- Tests first: exact request JSON shape; success returns the credential string; `error` response, `FunctionError`, unparsable response and SDK exceptions all throw an exception type that `CredentialService` already catches and maps to `CredentialServiceException` (read `CredentialService` and the interface's throws clause to confirm the right type); no payload/credential in logs.
- No retries; explicit client timeouts.
- Run `./gradlew spotlessApply build`.
- Demo: unit tests show the exact JSON sent to the Lambda.
- STOP. Suggested commit message (do NOT commit): `feat(example-cri): add lambda client and simple mdoc lambda handler`

## Task 5: Flag and wiring (tests first)
- Objective: add `MDOC_ISSUER_LAMBDA_ENABLED` (default false) and `MDOC_ISSUER_LAMBDA_FUNCTION_NAME` to `ConfigurationService`. Add a `LambdaClient` factory following the `KmsService.getClient`/`S3Service.getClient` pattern: local endpoint `http://localhost:3001` when `ENVIRONMENT` is `local` or `ci`. Update `CredentialHandlerFactory` and `ServicesFactory` so SIMPLE_MDOC uses `SimpleMdocLambdaHandler` when the flag is on and `SimpleMdocHandler` otherwise. The Lambda client and handler are only created when the flag is on if that avoids requiring the function name when off.
- Tests first: factory returns the right handler for flag on and off; config defaults covered; existing tests (including those constructing `CredentialHandlerFactory`) keep passing; flag-off behaviour unchanged.
- Demo: `./gradlew spotlessApply build` green; the flag selects the handler.
- STOP. Suggested commit message (do NOT commit): `feat(example-cri): select simple mdoc lambda handler behind a flag`

## Task 6: Local end-to-end run (Stage 1 acceptance)
- Objective: write a short runbook in `mdoc-issuer/README.md` and the CRI README: docker compose up; `sam build`; `sam local start-lambda`; run the CRI with `MDOC_ISSUER_LAMBDA_ENABLED=true`, `MDOC_ISSUER_LAMBDA_FUNCTION_NAME` and `ENVIRONMENT=local`; issue a SIMPLE_MDOC credential through the existing local flow (test-harness or `integration-tests`; read them to find the exact route); run `verify:credential` on the result. Then repeat with the flag off to confirm the Java path is unchanged. Document the backup option (local library via `npm install --no-save`, record library commit with the `lib:info` approach in `12-local-library-install.md`) and that the pinned version is 0.2.0.
- Many steps need a human running Docker/SAM/the CRI; the agent writes the runbook and checks, and asks the human to run and paste results.
- Demo (Stage 1 acceptance): a credential issued by the CRI and built by the Lambda passes content and COSE signature checks; flag-off still works.
- STOP. Suggested commit message (do NOT commit): `docs(mdoc-issuer): add local end-to-end runbook`

## Stage 2: manual deploy to dev (OUTLINE ONLY; detail after Stage 1 sign-off)
- Task 7: Pre-checks by a human with dev access (the agent writes the checklist, runs no AWS commands): `nodejs26.x` in eu-west-2; code signing config and permissions boundary behaviour for a manual `sam deploy`; dev VPC Lambda and KMS interface endpoints; whether the dev ECS task can reach the Lambda; the cross-account `kms:Sign` grant from the Lambda execution role to the build-account doc-signing key (899032468188) (needs a one-off key policy change in the build account); confirm VpcConfig handling.
- Task 8: Manual `sam deploy` to dev (personal stack preferred per `12-local-library-install.md` 5a), direct `aws lambda invoke` smoke test, `verify:credential` against the real certificate.
- Task 9: Set CRI flag and function name in dev and add `lambda:InvokeFunction` for `WalletBEECSTaskRole` (small manual/minimal template change), issue a credential end to end in dev and verify. Rollback: turn the flag off.
- Out of scope: pipelines, tfvars, promotion to other environments, CI workflow changes.

## Open items
- Whether `public.ecr.aws/lambda/nodejs:26-arm64` exists and SAM 1.174.1 can run it with `start-lambda` (Task 0 item 3). Fallback if not: a small Node server wrapping the handler (earlier design D21), after confirming with the user.
- The library and AWS SDK clients have only been tested on Node 22 so far; Task 1 is the first run on Node 26.
- Whether `VpcConfig` (DSC `VpcStackName` ImportValue) works under `sam local` (Task 3).
- Confirm in Task 4 which exception type `CredentialService` catches for Lambda failures.

## Rules for the executing agent (summary)
- Never commit or change git state. Stop after every task and show the suggested commit message.
- TDD: tests first, gate once at the end of the cycle. Follow the library conventions for `mdoc-issuer/`.
- Read code to answer questions; do not assume. Decisions in this plan are changed only by the user.
- No AWS commands against real accounts; no secrets echoed; no PII in logs.
