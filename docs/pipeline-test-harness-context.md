# Running the test harness in the example credential issuer pipeline

Context summary written 2 December 2026. It records what was asked, what was built, what was verified and what is still open, so the work can be picked up later.

## Goal

Run the test harness automatically in the **build** environment, in a test container, as part of the example credential issuer pipeline (sam-deploy-pipeline).

Constraints given:

- The pipeline infrastructure already exists and works. It previously ran the example credential issuer unit tests from `example-credential-issuer/Dockerfile.test`.
- The harness image is `test-harness/Dockerfile.test`. The test-container push jobs in push-to-main and dev-deploy pass `docker-context-directory: ./test-harness`, and `_reusable-test-container-push-ecr.yml` is unchanged from `main` (it builds `Dockerfile.test` in that directory and tags it `latest`). The old `example-credential-issuer/Dockerfile.test` and `run-tests.sh` (Gradle unit tests) were deleted.
- The new container does not need to run the example credential issuer unit tests. It runs the harness only.
- Only the **mdoc** credential is tested in the pipeline.
- Everything the container needs should come from the stack outputs.
- In build, the negative tests must be skipped by a flag on the harness.

## What was built

| File | Purpose |
|---|---|
| `test-harness/Dockerfile.test` | Pipeline test image. Node 22.17.0 (matches `.nvmrc`), AWS CLI v2, curl. Build context is `test-harness/`. Provides `/run-tests.sh`, which the pipeline buildspec calls. |
| `test-harness/Dockerfile.test.dockerignore` | Keeps `node_modules`, `dist`, `results` and similar out of the build context. |
| `test-harness/run-pipeline-tests.sh` | Pipeline entry point, exposed in the image as `/run-tests.sh` (the name `run-tests.sh` is already taken in `test-harness/`). Reads config from `CFN_*` variables, creates a test document, fetches a credential offer, starts the harness server, runs the tests, copies the JUnit report. |
| `example-credential-issuer/deploy/template.yaml` | Three new outputs (below). |
| `test-harness/src/config.ts`, `src/config.test.ts`, `test/credential-issuer-tests.test.ts` | New `SKIP_NEGATIVE_TESTS` flag and its unit tests. |
| `test-harness/run-test-harness.sh`, `test-harness/README.md` | New `--skip-negative-tests` option for local runs, and updated README. |

The pipeline test container no longer runs the example credential issuer unit tests.

## How a pipeline run works

1. The pipeline's CodeBuild test project runs the image (`<TestImageRepositoryUri>:latest`) and calls `/run-tests.sh`.
2. Before that, the buildspec reads the outputs of the SAM stack (the example credential issuer stack) and exports each as `CFN_<OutputKey>`. It also sets `SAM_STACK_NAME` and `TEST_REPORT_ABSOLUTE_DIR`.
3. `run-pipeline-tests.sh` maps the stack outputs to harness configuration:

   | Stack output (`CFN_` prefix in the container) | Used as |
   |---|---|
   | `CredIssuerFriendlyUrl` (existed already) | `CRI_URL` (a bare host gets `https://` added) |
   | `CredIssuerAuthServerUrl` (new) | `TEST_HARNESS_URL` (the `aud` the issuer puts in pre-authorised codes) |
   | `CredIssuerOidcClientId` (new) | `CLIENT_ID` (the `clientId` the issuer puts in pre-authorised codes) |
   | `CredIssuerCredentialStoreUrl` (new) | `DOCUMENT_BUILDER_URL` |

   Each can be overridden by setting `CRI_URL`, `TEST_HARNESS_URL`, `CLIENT_ID` or `DOCUMENT_BUILDER_URL` directly.
4. The script creates a test document by calling `GET <document builder>/dvs/build-driving-licence` without following redirects. The 302 `Location` header contains `/dvs/view-credential-offer/<itemId>?type=org.iso.18013.5.1.mDL`, and the script extracts the itemId.
5. It requests a credential offer: `GET <CRI_URL>/credential_offer?walletSubjectId=…&itemId=…&credentialType=org.iso.18013.5.1.mDL`. The issuer returns the wallet deep link as a JSON string, which the script unquotes and exports as `CREDENTIAL_OFFER_DEEP_LINK`.
6. It starts the harness server (`npm run execute`, port 3001), waits for it, runs `npm run test`, stops the server, and copies `results/report.xml` to `$TEST_REPORT_ABSOLUTE_DIR/report-mdoc.xml`. The pipeline publishes `results/**/*`.
7. The script exits non-zero if the document step, the offer request or the tests fail.

### Negative tests

`Credential (Invalid Requests)` assumes signature verification is enabled. Where it is disabled, those requests are accepted and redeem the offer, which breaks the happy-path tests.

- The harness reads `SKIP_NEGATIVE_TESTS=true` and uses `describe.skip` for that block.
- `run-pipeline-tests.sh` always sets it, because the harness only runs in build.
- Locally, use `./run-test-harness.sh … --skip-negative-tests`.

## Facts established about the pipeline (read from `devplatform-deploy/sam-deploy-pipeline/template.yaml`)

- The test image is the CodeBuild environment image. It runs `/run-tests.sh` from the buildspec.
- Stack outputs are flattened with `awk '{ printf("export CFN_%s=\"%s\"\n", $1, $2) }'`, so **output values must not contain spaces**. All outputs added here are single tokens.
- Only outputs of the SAM stack are passed through. The document builder's URL had to be added as an output of the issuer stack.
- `RunTestContainerInVPC` is `False` for this pipeline (confirmed by the user), so the container runs outside the VPC with normal internet access.
- The user confirmed the document builder has no WAF and no IP allow-list.

## Facts established about the applications

- The issuer fetches documents from `<CredentialStoreUrl>/document/<itemId>`. That host is the document builder (`stub-credential-issuer.wallet-onboarding.<env>.account.gov.uk`).
- The document builder creates every item with `randomUUID()` from its forms and stores it in the `<stack>-documents` DynamoDB table, with a photo in S3. Rows have a `timeToLive` of 43,200 seconds (12 hours).
- The itemId `03266ff7-2cbc-4e26-874d-5a80eb6daf7d` that was first used in the script exists only in the integration test mock (`example-credential-issuer/integration-tests/mocks/config/documents.json`). It does not exist in real environments, which is why the script now creates a document each run.
- The DVS routes (`/dvs/*`) are mounted before the OIDC auth middleware in `document-builder/src/app.ts`, so they never require login.
- `guardRouteByEnvironment` allows DVS routes in build.
- The GDS document builders (forms) sit behind auth in build, so they cannot be called unauthenticated.

## Verification done

All locally, against stubs. Nothing has run in the real pipeline or against a real build environment.

- The image builds on linux/amd64.
- `/run-tests.sh` exits non-zero when variables are missing or runs fail, and lists every missing variable.
- Document creation was tested against a stub document builder for a 302 with an itemId, a 302 without one, and a non-302.
- The harness server starts, the tests run and the JUnit report is copied.
- The skip flag was checked: the negative tests are skipped when `SKIP_NEGATIVE_TESTS=true`.
- Harness `build`, `lint`, `format:check` and the config unit tests pass.
- `sam validate --lint` on the issuer template reports only `E3020` and `W3005` findings on `ExampleCredIssuerLowContainerTaskCountAlarm`, none on outputs. It was not checked whether those predate this work.

## Still unverified for build

- `CredIssuerOidcClientId` uses an SSM dynamic reference (`{{resolve:ssm:…}}`) inside `Outputs`. The CloudFormation documentation does not forbid it, but it was not confirmed, and SAM passes dynamic references through its transform unresolved. A real deploy to build is the only check. If it fails or comes back as a literal `{{resolve:…}}`, either read the client ID from SSM in the script (needs `ssm:GetParameter` on the test role) or set it another way.
- The deployed build stack actually runs the document builder with `ENVIRONMENT=build`.
- `/credential_offer` on the issuer is reachable unauthenticated from CodeBuild. The integration workflow calls it unauthenticated, but that is local.
- The first real run. The harness tests have not been seen to pass against a real issuer.
- Once merged, push-to-main pushes this image as `latest`, which the pipeline already uses.

## Next steps (build)

1. Deploy the issuer stack to build and check the three new outputs, especially that `CredIssuerOidcClientId` resolves and is not a literal `{{resolve:…}}`.
2. Merge, so push-to-main publishes the image as `latest`.
3. Confirm the first real run, using the open points above.

## Mistakes made during the work (for context)

- An early answer said the issuer template had no `Outputs` section. It already had `CredIssuerFriendlyUrl`, which a grep missed.
- Reports were first written to `/results`, which the pipeline does not publish. They now go to `$TEST_REPORT_ABSOLUTE_DIR`.
- The script now takes everything from the stack outputs.
