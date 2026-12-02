# Running the test harness in the example credential issuer pipeline

Context summary written 2 December 2026. It records what was asked, what was built, what was verified and what is still open, so the work can be picked up later.

## Goal

Run the test harness automatically in the **build** and **staging** environments, in a test container, as part of the example credential issuer pipeline (sam-deploy-pipeline).

Constraints given:

- The pipeline infrastructure already exists and works. It runs the example credential issuer unit tests from `example-credential-issuer/Dockerfile.test`.
- `Dockerfile.test` must not be overwritten while this is trialled, so a separate Dockerfile was created.
- The new container does not need to run the example credential issuer unit tests. It runs the harness only.
- Only the **mdoc** credential is tested in the pipeline.
- Everything the container needs should come from the stack outputs.
- In build, the negative tests must be skipped by a flag on the harness.

## What was built

| File | Purpose |
|---|---|
| `test-harness/Dockerfile.harness-test` | Candidate test image. Node 22.17.0 (matches `.nvmrc`), AWS CLI v2, curl. Build context is `test-harness/`. Provides `/run-tests.sh`, which the pipeline buildspec calls. |
| `test-harness/Dockerfile.harness-test.dockerignore` | Keeps `node_modules`, `dist`, `results` and similar out of the build context. |
| `test-harness/run-pipeline-harness.sh` | Pipeline entry point. Reads config from `CFN_*` variables, creates a test document, fetches a credential offer, starts the harness server, runs the tests, copies the JUnit report. |
| `.github/workflows/example-cri-harness-test-container-candidate.yml` | Manual workflow (`workflow_dispatch`) that builds and pushes the candidate image to the test ECR repository with tag `harness-test`. The `latest` tag, built from `Dockerfile.test` by push-to-main, is not touched. |
| `.github/workflows/_reusable-test-container-push-ecr.yml` | Gained `dockerfile` and `image-tag` inputs. Defaults are the old values (`Dockerfile.test`, `latest`), so existing behaviour is unchanged. |
| `example-credential-issuer/deploy/template.yaml` | Three new outputs (below). |
| `test-harness/src/config.ts`, `src/config.test.ts`, `test/credential-issuer-tests.test.ts` | New `SKIP_NEGATIVE_TESTS` flag and its unit tests. |
| `test-harness/run-test-harness.sh`, `test-harness/README.md` | New `--skip-negative-tests` option for local runs, and updated README. |

An earlier version of the Dockerfile lived in `example-credential-issuer/` and also ran the Gradle unit tests. It was removed when the container became harness-only. Check `git status`: those two files may show as deleted if they were committed in between.

## How a pipeline run works

1. The pipeline's CodeBuild test project runs the image (`<TestImageRepositoryUri>:latest`) and calls `/run-tests.sh`.
2. Before that, the buildspec reads the outputs of the SAM stack (the example credential issuer stack) and exports each as `CFN_<OutputKey>`. It also sets `TEST_ENVIRONMENT`, `SAM_STACK_NAME` and `TEST_REPORT_ABSOLUTE_DIR`.
3. `run-pipeline-harness.sh` maps the stack outputs to harness configuration:

   | Stack output (`CFN_` prefix in the container) | Used as |
   |---|---|
   | `CredIssuerFriendlyUrl` (existed already) | `CRI_URL` (a bare host gets `https://` added) |
   | `CredIssuerAuthServerUrl` (new) | `TEST_HARNESS_URL` (the `aud` the issuer puts in pre-authorised codes) |
   | `CredIssuerOidcClientId` (new) | `CLIENT_ID` (the `clientId` the issuer puts in pre-authorised codes) |
   | `CredIssuerCredentialStoreUrl` (new) | `DOCUMENT_BUILDER_URL` |

   Each can be overridden by setting `CRI_URL`, `TEST_HARNESS_URL`, `CLIENT_ID` or `DOCUMENT_BUILDER_URL` directly.
4. The script creates a test document by calling `GET <document builder>/dvs/build-driving-licence` without following redirects. The 302 `Location` header contains `/dvs/view-credential-offer/<itemId>?type=org.iso.18013.5.1.mDL`, and the script extracts the itemId. `HARNESS_ITEM_ID` skips this step and uses an existing document.
5. It requests a credential offer: `GET <CRI_URL>/credential_offer?walletSubjectId=…&itemId=…&credentialType=org.iso.18013.5.1.mDL`. The issuer returns the wallet deep link as a JSON string, which the script unquotes and exports as `CREDENTIAL_OFFER_DEEP_LINK`.
6. It starts the harness server (`npm run execute`, port 3001), waits for it, runs `npm run test`, stops the server, and copies `results/report.xml` to `$TEST_REPORT_ABSOLUTE_DIR/report-mdoc.xml`. The pipeline publishes `results/**/*`.
7. The script exits non-zero if the document step, the offer request or the tests fail.

### Negative tests

`Credential (Invalid Requests)` assumes signature verification is enabled. Where it is disabled, those requests are accepted and redeem the offer, which breaks the happy-path tests.

- The harness reads `SKIP_NEGATIVE_TESTS=true` and uses `describe.skip` for that block.
- `run-pipeline-harness.sh` sets it automatically when `TEST_ENVIRONMENT` is `build`. `HARNESS_SKIP_NEGATIVE_TESTS=true|false` overrides this.
- Locally, use `./run-test-harness.sh … --skip-negative-tests`.
- Staging currently runs the negative tests by default. Whether signature verification is enabled in staging is unknown.

## Facts established about the pipeline (read from `devplatform-deploy/sam-deploy-pipeline/template.yaml`)

- The test image is the CodeBuild environment image. It runs `/run-tests.sh` from the buildspec.
- Stack outputs are flattened with `awk '{ printf("export CFN_%s=\"%s\"\n", $1, $2) }'`, so **output values must not contain spaces**. All outputs added here are single tokens.
- Only outputs of the SAM stack are passed through. The document builder's URL had to be added as an output of the issuer stack.
- `ENVIRONMENT` is not set. The pipeline sets `TEST_ENVIRONMENT`.
- `RunTestContainerInVPC` is `False` for this pipeline (confirmed by the user), so the container runs outside the VPC with normal internet access.
- The user confirmed the document builder has no WAF and no IP allow-list.

## Facts established about the applications

- The issuer fetches documents from `<CredentialStoreUrl>/document/<itemId>`. That host is the document builder (`stub-credential-issuer.wallet-onboarding.<env>.account.gov.uk`).
- The document builder creates every item with `randomUUID()` from its forms and stores it in the `<stack>-documents` DynamoDB table, with a photo in S3. Rows have a `timeToLive` of 43,200 seconds (12 hours).
- The itemId `03266ff7-2cbc-4e26-874d-5a80eb6daf7d` that was first used in the script exists only in the integration test mock (`example-credential-issuer/integration-tests/mocks/config/documents.json`). It does not exist in real environments, which is why the script now creates a document each run.
- The DVS routes (`/dvs/*`) are mounted before the OIDC auth middleware in `document-builder/src/app.ts`, so they never require login.
- `guardRouteByEnvironment` only allows DVS routes in `local`, `dev`, `build` and `integration`. In **staging** they redirect to `/start`.
- The GDS document builders (forms) sit behind auth in build and staging, so they cannot be called unauthenticated.

## Verification done

All locally, against stubs. Nothing has run in the real pipeline or against a real build or staging environment.

- The image builds on linux/amd64.
- `/run-tests.sh` exits non-zero when variables are missing or runs fail, and lists every missing variable.
- Document creation was tested against a stub document builder for a 302 with an itemId, a 302 without one, and a non-302.
- The harness server starts, the tests run and the JUnit report is copied.
- The skip flag was checked: with `TEST_ENVIRONMENT=build` the negative tests are skipped, and with `staging` they run.
- Harness `build`, `lint`, `format:check` and the config unit tests pass.
- `sam validate --lint` on the issuer template reports only `E3020` and `W3005` findings on `ExampleCredIssuerLowContainerTaskCountAlarm`, none on outputs. It was not checked whether those predate this work.

## Still unverified for build

- `CredIssuerOidcClientId` uses an SSM dynamic reference (`{{resolve:ssm:…}}`) inside `Outputs`. The CloudFormation documentation does not forbid it, but it was not confirmed, and SAM passes dynamic references through its transform unresolved. A real deploy to build is the only check. If it fails or comes back as a literal `{{resolve:…}}`, either read the client ID from SSM in the script (needs `ssm:GetParameter` on the test role) or set it another way.
- The deployed build stack actually runs the document builder with `ENVIRONMENT=build`.
- `/credential_offer` on the issuer is reachable unauthenticated from CodeBuild. The integration workflow calls it unauthenticated, but that is local.
- The first real run. The harness tests have not been seen to pass against a real issuer.
- The pipeline must be pointed at the `harness-test` image tag to try it. That configuration is not in this repo.

## Unresolved: no test document in staging

In staging the script cannot create a document, because the document builder's environment guard blocks `/dvs/build-driving-licence`. Without an itemId the credential offer request fails. `HARNESS_ITEM_ID` exists to supply one, but nothing provides it yet.

### Options

**A. Seed one fixed document into the staging document builder**
Write a row to the staging `<doc-builder-stack>-documents` table and a photo to the photos S3 bucket under the same itemId, then give the ID to the container.

- The row needs `itemId`, `documentId`, `vcType` `org.iso.18013.5.1.mDL`, `data` (see `buildDefaultDrivingLicenceData` in `document-builder/src/dvsDrivingLicenceBuilder/helpers/`), `credentialTtlSeconds`, `expectedUpdateSeconds: null`, and a `timeToLive` that is absent or far in the future. The table cleans up expired rows, and the default is 12 hours.
- The `data.portrait` field is an `s3://` URI, and the document endpoint reads the photo from S3 by itemId. The photo must exist or the endpoint returns 404.
- Pros: no application change, small blast radius.
- Cons: a one-off manual step that can drift or be cleaned up, and the table and bucket names must be confirmed.

**B. Create the fixed document as part of the document builder deployment**
Add a seeded test document (for example a custom resource) to the document builder stack, so it is recreated on every deploy.

- Pros: durable and reproducible.
- Cons: touches another stack and another team's deployment.

**C. Allow the DVS routes in staging**
Add `staging` to `allDvsRoutesEnvs` in `document-builder/src/config/environments.ts`.

- Pros: the same code path as build, with no seeding.
- Cons: exposes an unauthenticated document-creating route in staging, which is connected to the real One Login staging. It needs agreement from the document builder owners. The credential offer viewer chooses a wallet app from the DVS environment lists, and staging is in neither, so it may behave unexpectedly. This was not checked, and the script does not follow the redirect, so it may not matter.

**D. Run the harness in build only for now**
Skip staging in the pipeline until A, B or C is agreed.

- Pros: unblocks build immediately.
- Cons: staging is not covered, which is not what was asked for.

### Recommended path

1. Get build working first and confirm the open points above.
2. Decide between A (quickest) and B (most durable). C needs an explicit decision from the document builder owners.
3. Whichever is chosen, deliver the staging itemId to the container as `HARNESS_ITEM_ID`. The pipeline only passes stack outputs, so the simplest route is a new issuer stack output (for example `CredIssuerHarnessItemId`, with a staging-only value from a mapping or SSM parameter). The script would then read `CFN_CredIssuerHarnessItemId` as a fallback for `HARNESS_ITEM_ID`.

### Next steps for staging

1. Choose an option (A, B, C or D) with the document builder owners.
2. Find the staging document builder table name and photos bucket name, and the staging account and role that can write to them (needed for A and B).
3. Create the document with a long-lived `timeToLive` and upload its photo.
4. Check it with `GET https://stub-credential-issuer.wallet-onboarding.staging.account.gov.uk/document/<itemId>`, which should return 200 with the portrait filled in.
5. Add the stack output and the script fallback described above.
6. Settle the other staging questions below.

### Other open staging questions

- **Signature verification:** is it enabled in staging? If it is, the negative tests are valid there and the default (run them) is right. If it is disabled, add `staging` to the skip logic in `run-pipeline-harness.sh`.
- **Authorisation server URL:** the staging `AuthServerUrl` mapping is the real One Login staging token service (`https://token.staging.account.gov.uk`), unlike the other environments, which use `sts-mock…`. The harness signs its own access tokens, and the issuer fetches keys from the auth server URL. If the issuer verifies signatures in staging, the harness's tokens will be rejected, and this approach may not work there at all. This needs checking with whoever owns the staging auth setup.

## Mistakes made during the work (for context)

- An early answer said the issuer template had no `Outputs` section. It already had `CredIssuerFriendlyUrl`, which a grep missed.
- Reports were first written to `/results`, which the pipeline does not publish. They now go to `$TEST_REPORT_ABSOLUTE_DIR`.
- The script first relied on `ENVIRONMENT`, but the pipeline sets `TEST_ENVIRONMENT`. The script now takes everything from the stack outputs.
