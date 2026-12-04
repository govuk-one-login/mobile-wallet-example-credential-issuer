# Example credential issuer pipeline test container: credential offer now, test harness later

Context summary first written 2 December 2026, updated 4 December 2026 after a scope change. It records what was asked, what was built, what was verified and what is still open, so the work can be picked up later.

## Current scope (as of 4 December 2026)

The pipeline test container (sam-deploy-pipeline, **build** environment) **only creates a credential offer**. It does **not** run the test harness. The harness integration will happen at a different time. See "Reintegrating the test harness" below.

Constraints that still apply:

- The pipeline infrastructure already exists and works. It previously ran the example credential issuer unit tests from `example-credential-issuer/Dockerfile.test`.
- The image is `test-harness/Dockerfile.test`. The test-container push jobs in push-to-main and dev-deploy pass `docker-context-directory: ./test-harness`, and `_reusable-test-container-push-ecr.yml` is unchanged from `main` (it builds `Dockerfile.test` in that directory and tags it `latest`). The old `example-credential-issuer/Dockerfile.test` and `run-tests.sh` (Gradle unit tests) were deleted.
- The container does not run the example credential issuer unit tests.
- Only the **mdoc** credential is used in the pipeline.
- Everything the container needs should come from the stack outputs.

## What the container does now

| File | Purpose |
|---|---|
| `test-harness/Dockerfile.test` | Slim pipeline test image: Node 22.17.0 base, AWS CLI v2, curl. Copies only `run-pipeline-tests.sh`. Build context is `test-harness/`. Provides `/run-tests.sh`, which the pipeline buildspec calls. |
| `test-harness/Dockerfile.test.dockerignore` | Keeps `node_modules`, `dist`, `results` and similar out of the build context. Unchanged. |
| `test-harness/run-pipeline-tests.sh` | Pipeline entry point, exposed in the image as `/run-tests.sh` (the name `run-tests.sh` is already taken in `test-harness/`). It creates a test document, fetches a credential offer and logs it. It no longer starts the harness. |
| `example-credential-issuer/deploy/template.yaml` | Three new outputs (below). Two of them are not used by the script at present. |
| `test-harness/src/config.ts`, `src/config.test.ts`, `test/credential-issuer-tests.test.ts` | `SKIP_NEGATIVE_TESTS` flag and its unit tests. Unchanged, still in place for later. |
| `test-harness/run-test-harness.sh`, `test-harness/README.md` | `--skip-negative-tests` option for local runs, and updated README. Unchanged. |

### How a pipeline run works now

1. The pipeline's CodeBuild test project runs the image (`<TestImageRepositoryUri>:latest`) and calls `/run-tests.sh`.
2. Before that, the buildspec reads the outputs of the SAM stack (the example credential issuer stack) and exports each as `CFN_<OutputKey>`. It also sets `SAM_STACK_NAME` and `TEST_REPORT_ABSOLUTE_DIR`.
3. `run-pipeline-tests.sh` reads:

   | Stack output (`CFN_` prefix in the container) | Used as |
   |---|---|
   | `CredIssuerFriendlyUrl` (existed already) | `CRI_URL` (a bare host gets `https://` added) |
   | `CredIssuerCredentialStoreUrl` (new) | `DOCUMENT_BUILDER_URL` (a bare host gets `https://` added) |

   Each can be overridden by setting `CRI_URL` or `DOCUMENT_BUILDER_URL` directly. `WALLET_SUBJECT_ID` is optional.
4. It creates a test document by calling `GET <document builder>/dvs/build-driving-licence` without following redirects. The 302 `Location` header contains `/dvs/view-credential-offer/<itemId>?type=org.iso.18013.5.1.mDL`, and the script extracts the itemId.
5. It requests a credential offer: `GET <CRI_URL>/credential_offer?walletSubjectId=…&itemId=…&credentialType=org.iso.18013.5.1.mDL`. The issuer returns the wallet deep link as a JSON string, which the script unquotes and logs as `CREDENTIAL_OFFER_DEEP_LINK=<link>`.
6. It exits non-zero if the required variables are missing, or the document step or the offer request fails. It writes no report files, so nothing is published to `$TEST_REPORT_ABSOLUTE_DIR`.

The offer is only printed to the CodeBuild log. It contains a pre-authorised code, which is acceptable for build but worth remembering. If something later needs the offer, decide how it is passed on (log, file in the published results, etc.).

## Reintegrating the test harness

The last version of the script and image that ran the harness is in git at commit `4d3b602` (`feat(example-cri): deleted old dockerfiles`):

```
git show 4d3b602:test-harness/run-pipeline-tests.sh
git show 4d3b602:test-harness/Dockerfile.test
```

Changes needed to put it back:

1. **`test-harness/Dockerfile.test`**
   - Restore the `builder` stage (`npm ci --ignore-scripts`, copy `tsconfig.json` and `src`, `npm run build`).
   - In the final stage, copy `node_modules` and `dist` from the builder, then `src`, `test`, `jest.config.ts`, `tsconfig.json`, `package.json`, `.npmrc` and `run-pipeline-tests.sh`.
   - Create `/app/results` (the harness writes `results/report.xml`) and keep `chown -R node:node /app /results`.
   - Update the header comment and the `ENTRYPOINT` comment back to "runs the harness".
   - Keep Node at 22.17.0 (matches `.nvmrc`).
2. **`test-harness/run-pipeline-tests.sh`** (restore from `4d3b602`, or re-add the following)
   - `cd "$(dirname "$0")"` at the top, so `npm run` works.
   - Read the two extra stack outputs and make them required: `CFN_CredIssuerAuthServerUrl` becomes `TEST_HARNESS_URL`, and `CFN_CredIssuerOidcClientId` becomes `CLIENT_ID`.
   - Add `REPORT_DIR="${REPORT_DIR:-${TEST_REPORT_ABSOLUTE_DIR:-/results}}"`, `PORT="${PORT:-3001}"` and `mkdir -p "$REPORT_DIR"`.
   - `export SKIP_NEGATIVE_TESTS=true` (see below).
   - After the offer is fetched, export `PORT TEST_HARNESS_URL CRI_URL CLIENT_ID WALLET_SUBJECT_ID`, `CREDENTIAL_OFFER_DEEP_LINK` (the unquoted offer), `CREDENTIAL_FORMAT` (`mdoc`) and `HAS_NOTIFICATION_ENDPOINT=true`.
   - Start the server with `npm run execute` in the background (log to `/tmp/test-harness-server-<format>.log`) and poll `http://localhost:$PORT/` for up to 30 seconds, failing if the process dies.
   - `rm -f results/report.xml`, run `npm run test`, stop the server (also in an `EXIT` trap), then copy `results/report.xml` to `$REPORT_DIR/report-<format>.xml`. Fail the script if the tests fail.
   - Update the header comment.
3. **Pipeline / buildspec**: no change is expected. The buildspec already calls `/run-tests.sh`, exports `CFN_*` and publishes `results/**/*` from `$TEST_REPORT_ABSOLUTE_DIR`. Reports must go to `$TEST_REPORT_ABSOLUTE_DIR`, not `/results`, or they are not published.
4. **`example-credential-issuer/deploy/template.yaml`**: no change needed. `CredIssuerAuthServerUrl` and `CredIssuerOidcClientId` were left in place for the harness. `CredIssuerCredentialStoreUrl` is used now. Output values must not contain spaces (the buildspec flattens them with awk).
5. **Harness code**: no change needed. `SKIP_NEGATIVE_TESTS` is still supported by `test-harness/src/config.ts` and `test/credential-issuer-tests.test.ts`.
6. **Workflows**: `push-to-main.yml` and `dev-deploy.yml` already pass `docker-context-directory: ./test-harness`. `_reusable-test-container-push-ecr.yml` is unchanged from `main`. No change expected.
7. **README / docs**: update `test-harness/README.md` and this file when it is turned back on.
8. **Verification still to do for the harness** (none of it has run against a real environment): see "Still unverified" below.

### Negative tests (relevant when the harness returns)

`Credential (Invalid Requests)` assumes signature verification is enabled. In build it is disabled, so those requests are accepted and redeem the offer, which breaks the happy-path tests.

- The harness reads `SKIP_NEGATIVE_TESTS=true` and uses `describe.skip` for that block.
- `run-pipeline-tests.sh` should always set it, because the harness only runs in build.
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
- The itemId `03266ff7-2cbc-4e26-874d-5a80eb6daf7d` that was first used in the script exists only in the integration test mock (`example-credential-issuer/integration-tests/mocks/config/documents.json`). It does not exist in real environments, which is why the script creates a document each run.
- The DVS routes (`/dvs/*`) are mounted before the OIDC auth middleware in `document-builder/src/app.ts`, so they never require login.
- `guardRouteByEnvironment` allows DVS routes in build.
- The GDS document builders (forms) sit behind auth in build, so they cannot be called unauthenticated.

## Verification done

- Credential-offer-only version (4 December 2026): `bash -n` passes. Run against a local stub server (302 with itemId, then `/credential_offer`), it exits 0 and logs the unquoted deep link. With no variables set it exits 1 and lists both missing variables. The slimmed image builds on linux/amd64 and, run with no variables, exits 1 with the same errors.
- Earlier, with the harness (now removed from the script, details kept for reintegration): document creation was tested against a stub for a 302 with an itemId, a 302 without one, and a non-302. The harness server started, the tests ran and the JUnit report was copied. The skip flag was checked. Harness `build`, `lint`, `format:check` and the config unit tests passed.
- `sam validate --lint` on the issuer template reports only `E3020` and `W3005` findings on `ExampleCredIssuerLowContainerTaskCountAlarm`, none on outputs. It was not checked whether those predate this work.
- Nothing has run in the real pipeline or against a real build environment.

## Still unverified

For the current credential-offer step:

- The deployed build stack actually runs the document builder with `ENVIRONMENT=build`, so the DVS routes are allowed.
- `/credential_offer` on the issuer is reachable unauthenticated from CodeBuild. The integration workflow calls it unauthenticated, but that is local.
- `CredIssuerCredentialStoreUrl` is exported by the buildspec as `CFN_CredIssuerCredentialStoreUrl`.

For the harness, once reintegrated:

- `CredIssuerOidcClientId` uses an SSM dynamic reference (`{{resolve:ssm:…}}`) inside `Outputs`. The CloudFormation documentation does not forbid it, but it was not confirmed, and SAM passes dynamic references through its transform unresolved. A real deploy to build is the only check. If it fails or comes back as a literal `{{resolve:…}}`, either read the client ID from SSM in the script (needs `ssm:GetParameter` on the test role) or set it another way.
- The harness tests have not been seen to pass against a real issuer.

## Next steps (build)

1. Deploy the issuer stack to build and check the new outputs, especially `CredIssuerCredentialStoreUrl` (and, for later, that `CredIssuerOidcClientId` resolves and is not a literal `{{resolve:…}}`).
2. Merge, so push-to-main publishes the image as `latest`.
3. Confirm the first real run creates an offer.
4. When the harness is scheduled, follow "Reintegrating the test harness".

## Mistakes made during the work (for context)

- An early answer said the issuer template had no `Outputs` section. It already had `CredIssuerFriendlyUrl`, which a grep missed.
- Reports were first written to `/results`, which the pipeline does not publish. They should go to `$TEST_REPORT_ABSOLUTE_DIR`.
- The script now takes everything from the stack outputs.
