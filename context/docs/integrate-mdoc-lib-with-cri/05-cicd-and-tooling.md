# 05 CI/CD and tooling

Status: Reviewed (Task 11, ready for sign-off). Written in Task 5, revised after D16 and D17. Inputs: D5, D6, D9, D13, D15, D16, D17, `03-lambda-contract.md`, `12-local-library-install.md`.
Depends on checklist results: yes. GitHub secret values, the SonarCloud project, and what the infra pipeline outputs are covered in section 9 and in `06-infrastructure-and-deployment.md` (Task 6).

Paths are relative to the CRI repo root (`/Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer`). The new service is `mdoc-issuer/` (D15). The reference service is `document-signing-certificate-issuer/` ("DSC" below). Test and code-quality tooling follows the mdoc builder library repo (`/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder`), not DSC: the Lambda uses Vitest instead of Jest (D16, accepted by the user as a deviation from DSC). Wherever this file says "mirror DSC", it means the CI/CD pipeline shape, not the test tooling.

## 1. How CI/CD works today (what "mirror" means)

The requirement (R4) says to mirror DSC's PR-check and push-to-main workflows. In the repository as it is now, there are no per-service workflow files. All services share three workflows, and each service has a few jobs inside them:

| Workflow | Purpose | DSC jobs |
|---|---|---|
| `.github/workflows/pull-request-checks.yml` | Runs on pull requests. A `detect-changes` job (`dorny/paths-filter`) decides which service changed, then per-service jobs run. An aggregate job `pr-checks-complete` lists every job in `needs:` and is the one to mark as required in branch protection | `dsc-issuer-conventional-commits` (reusable `_reusable-conventional-commits.yml`, cocogitto `check --from-latest-tag`), `dsc-issuer-code-analysis` (reusable `_reusable-node-ci.yml`: `npm ci`, `format:check`, `test:cov`, Sonar scan and quality gate, Checkov on `template.yaml`) |
| `.github/workflows/push-to-main.yml` | Runs on push to `main` (and manual dispatch, which forces all services) | `dsc-issuer-code-analysis` (same reusable job), `dsc-issuer-deploy` (reusable `_reusable-sam-deploy.yml`) |
| `.github/workflows/dev-deploy.yml` | Manual `workflow_dispatch`. Inputs: `service` (a choice list) and `gitRef` (branch or SHA). Deploys that ref to dev | `dsc-issuer-deploy` (the same `_reusable-sam-deploy.yml`, with `DEV_*` secrets) |

So "mirror" means: add `mdoc-issuer` jobs, a path filter and a dispatch option to these three workflows, using the same reusable workflows, the same job pattern and the same secrets pattern. It does not mean creating new workflow files.

How the artifact reaches the infra pipeline (traced from `_reusable-sam-deploy.yml`):
1. `aws-actions/configure-aws-credentials` assumes `AWS_ROLE_ARN` (a GitHub Actions role in the target account, via OIDC) in `eu-west-2`.
2. `aws-actions/setup-sam` installs the SAM CLI at the `sam-version` input (default `1.160.0`).
3. `sam validate` then `sam build` in the service directory (esbuild builds the TypeScript).
4. `govuk-one-login/devplatform-upload-action` (pinned v4.4.1) signs the built Lambda with the AWS Signer profile `SIGNING_PROFILE_NAME`, zips and uploads the packaged template to the S3 bucket `ARTIFACT_BUCKET_NAME`.
5. The S3 upload triggers the SAM deploy pipeline created from the infra repo (`terraform/stacks/sam-pipelines`, entry `wallet-<service>-pipeline` in each environment's `sam-pipelines.tfvars`). The pipeline deploys the stack, applying `CodeSigningConfigArn` and `PermissionsBoundary` parameters. Build promotes to staging and integration (D5).
6. Push to main uploads to the build account. Dev is reached only through `dev-deploy.yml` (dev pipelines do not promote).

Everything in steps 1 to 5 depends on GitHub repository secrets that name the role and bucket per service and per environment (section 9).

## 2. Findings that change the design

| # | Finding | Evidence | Effect |
|---|---|---|---|
| C1 | The pinned SAM CLI cannot build or validate `nodejs26.x`. Support was added in SAM CLI 1.173.0 ("feat: add support for nodejs26.x runtime", release notes). The shared workflows default to `1.160.0`. A local run with SAM CLI 1.166.2 (also older than 1.173.0) failed: `sam build` returned `'nodejs26.x' runtime is not supported`, and `sam validate --lint` returned cfn-lint error E3030 (`nodejs26.x` not in the allowed list) | Tested locally with a throwaway template (deleted). Release notes of aws-sam-cli v1.173.0 | New jobs pass `sam-version: 1.174.1` (the newest stable release, published 2026-11-25; 1.173.0 is the first with `nodejs26.x`, OQ-5.5 decided). Do not change the shared default, because other services use it. Not tested with 1.173.0 or later (not installed here) |
| C2 | `nodejs26.x` is generally available on Lambda since 20 November 2026 (preview since August) | AWS announcements | D6 holds. Availability in `eu-west-2` is assumed from "all commercial Regions" and goes in the checklist |
| C3 | `.github/workflows/` has no per-service files, but `quality-gate.manifest.json` points at files that do not exist now, for example `.github/workflows/document-signing-certificate-issuer-pull-request-checks.yml` with `jobs.check-conventional-commits` and `jobs.run-code-analysis` (same for document-builder, test-harness and example-credential-issuer). The manifest looks like it was written before the workflows were consolidated | `quality-gate.manifest.json` against `ls .github/workflows` | The new manifest entry should point at the real files and job ids (section 5). Fixing the stale entries is out of scope and is raised as OQ-5.1 |
| C4 | DSC's `Environment` parameter only allows `dev`, `build` and `integration`. The new Lambda must also run in `staging` (D5 promotes build to staging) | `document-signing-certificate-issuer/template.yaml` | The new template allows `staging` too (Task 6) |
| C5 | DSC's `package.json` has `engines: ">=22.0.0 <23.0.0"` and `.nvmrc` is `lts/jod` (Node 22). Both exclude Node 26. The library `.npmrc` and the DSC `.npmrc` set `engine-strict=true` | DSC files | The new project cannot copy them. See section 6 |
| C6 | DSC's CI job does not pass `lint-script`, so ESLint runs only in pre-commit, not in CI. It only runs `format:check`, tests and Sonar. The library repo runs lint, format check and typecheck in CI (`typecheck-lint-format.yaml`) | `pull-request-checks.yml`, library `.github/workflows/typecheck-lint-format.yaml` | Follow the library here: run lint and typecheck in CI too (OQ-5.3) |
| C7 | DSC has no PR-time `sam validate` or `sam build`. They first run at push to main, in `_reusable-sam-deploy.yml`. With C1 (a Node 26 runtime that the default SAM CLI rejects), a PR could pass and the build on main could fail | `_reusable-sam-deploy.yml` and the PR job list | Decided addition (OQ-5.2): a PR job using the existing `_reusable-sam-validate.yml` with `run-sam-build: true` and `sam-version: 1.174.1` |
| C8 | `dev-deploy.yml` already lets a developer deploy any branch or SHA of a service to dev from GitHub (built in CI by `npm ci` from the lockfile, signed, uploaded to the dev artifact bucket). It can only use the published library pin | `.github/workflows/dev-deploy.yml` | This is the CI route for D13. It does not allow a local library. The laptop route in `12-local-library-install.md` 5a is separate |
| C9 | Java removal of `keyAuthorizations` (commit `30dc1c3`, 2026-11-09, DCMAW-24323) was reverted on 2026-11-12 (`9a0fdd5`, PR #890). `KeyAuthorizations.java` and its serializer are still in the CRI. So Java still emits `keyAuthorizations` today, which matches the published library 0.2.0 and not the local library HEAD | `git log --grep=KeyAuthorizations` | Supports the decision to pin `0.2.0` now (D18, OQ-3.1 option c). D7 says "Java will remove it separately", which is currently not true. No decision is changed here |
| C10 | `.github/CODEOWNERS` has only the global rule `* @govuk-one-login/mobile-wallet-backend @govuk-one-login/mobile-leads @govuk-one-login/mobile-wallet-team` | `.github/CODEOWNERS` | The new directory and the schema are already covered. In `03-lambda-contract.md` section 2 I said CODEOWNERS entries are needed for the schema. That is not needed unless the owners should differ (section 5) |
| C11 | `cog.toml` has no `scopes` list. PR titles are checked by `amannn/action-semantic-pull-request` with no scope restriction, and commits by cocogitto and the `conventional-pre-commit` hook, which takes only a list of types | `cog.toml`, `conventional-pr-title-check.yaml`, `.pre-commit-config.yaml` | Any scope is accepted. The convention in use is `type(service): ...` (for example `feat(example-cri): ...`). Use `mdoc-issuer` |
| C12 | The Java CRI Docker build runs only `./gradlew installDist` and copies only `src/`, so it does not see files outside `example-credential-issuer/`. Unit tests run through `./gradlew clean build` in `_reusable-java-ci.yml` on a full checkout (`fetch-depth: 0`) | `example-credential-issuer/Dockerfile`, `_reusable-java-ci.yml` | A Java contract test can read `../mdoc-issuer/schema/` from the Gradle test task. `Dockerfile.test` and the integration-test container were not read, so whether any test runs inside an image is unverified |
| C13 | Library test and quality setup (the guide for the Lambda, D16): Vitest 5 with the v8 coverage provider (`vitest.config.ts`: `include: src/**/*.test.ts`, coverage reporters `text` and `lcov`, thresholds 100 for lines, functions, branches and statements, type tests enabled for `tests/**/*.test-d.ts`); ESLint 10 flat config with `typescript-eslint` `strictTypeChecked` and `projectService`-style `parserOptions.project: true`; `tsconfig.json` with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedModules`, `moduleResolution: bundler`, target ES2023; Prettier with no config file (defaults: double quotes, semicolons, width 80) and `.prettierignore` listing `dist/` and `node_modules/`; TypeScript 6.0.3 pinned exactly; `verify` script = lint + format:check + typecheck + test; co-located unit tests (`foo.ts` next to `foo.test.ts`), real-encoder tests as `*.encoding.test.ts`, `tests/` only for public interface and component tests; TDD, 100% coverage, no `--no-verify`; Sonar with `sonar.tests` and `sonar.test.inclusions`; pre-commit runs eslint, prettier check and typecheck on commit and the tests on push | Library `vitest.config.ts`, `eslint.config.js`, `tsconfig.json`, `package.json`, `AGENTS.md`, `sonar-project.properties`, `.pre-commit-config.yaml` | Section 4 adopts these for `mdoc-issuer/`. Proposed, to confirm: the 100% coverage threshold and Prettier defaults (OQ-5.9) |
| C14 | The library's own CI tests only Node 22 (`.nvmrc` `22.22.2`, used by lint, typecheck and Sonar) and, for the built package, Node 22 and 24 (matrix). Publishing uses Node 24. Node 26 is not in any library workflow | Library `.github/workflows/*.y*ml` | Answers the question left open in `08` 3.3: the library has never been run on Node 26 by its own CI. The Lambda's CI runs on Node 26 and is the first place it is exercised (OQ-5.7) |
| C15 | Vitest 5.1.x declares `engines.node` `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` (so Node 23 and 25 are excluded) and peer-requires `@types/node` `^22 \|\| >=24`. A fresh `npm install` of the exact older pins `vitest@5.1.1` and `@vitest/coverage-v8@5.1.1` failed on this machine's npm 10.9.8 with `Cannot read properties of null (reading 'edgesOut')` (an npm peer-resolution error). The same install with `vitest` and `@vitest/coverage-v8` at `5.1.2` (latest), or with the library's ranges, succeeded | Tested locally in a throwaway project (deleted) | Create the first lockfile with the latest 5.1.x for both packages, and keep `engines.node` compatible with Vitest (see section 4). Once a lockfile exists `npm ci` is not affected by this resolver path |

## 3. Node 26 compatibility check

| Component | Where it is set | Node 26 status | Evidence |
|---|---|---|---|
| Lambda runtime `nodejs26.x` | `Globals.Function.Runtime` in the template | GA since 2026-11-20. `eu-west-2` availability unverified | AWS announcements. Checklist item (Task 9) |
| SAM CLI | `sam-version` input to `_reusable-sam-deploy.yml` and `_reusable-sam-validate.yml` (default `1.160.0`) | Not supported below 1.173.0 (C1). Use `1.174.1` (newest stable; 1.173.0 is the first supported) | Tested on 1.166.2 (failed). Release notes for 1.173.0 |
| cfn-lint (inside `sam validate --lint`) | Bundled with SAM CLI | Rejects `nodejs26.x` in the tested version. DSC does not use `--lint`, so mirror DSC and do not use it. Standalone cfn-lint is not used in CI | Tested, E3030 |
| Checkov | `bridgecrewio/checkov-action` pinned to v12.3142.0, run on `template.yaml` | A local Checkov 3.4.5 scan of a `nodejs26.x` function produced no runtime finding (only the usual VPC, DLQ and concurrency checks). The action's own Checkov version was not checked | Tested locally |
| `actions/setup-node` v7.1.0 with `node-version-file` | `_reusable-node-ci.yml`, `_reusable-sam-deploy.yml` | Not verified. A `.nvmrc` of `26` should resolve | Not tested |
| esbuild 0.28.2 (SAM esbuild build method) | `package.json` and template `Metadata.BuildProperties` | Works. Bundled the library in ESM and CJS with `Target: es2020`, `Minify: true`, `MainFields: module,main` (see 12 section 3). The runtime check on Node 26 was not done | Tested (on Node 22.23.2) |
| Vitest 5.1.2 with `@vitest/coverage-v8` 5.1.2, TypeScript 6.0.3, `aws-sdk-client-mock` 4.1.0 with `aws-sdk-client-mock-vitest` 8.0.0 (peer `vitest ^5`), `@aws-sdk/client-kms` | Dev dependencies of the Lambda (replace Jest, ts-jest and `aws-sdk-client-mock-jest`, D16) | Declared compatible with Node 26 (Vitest `engines` includes `>=26.0.0`). A test project on Node 22.23.2 passed: a test importing the library, `buildMdoc`, `instanceof MdocBuilderError`, a KMS `SignCommand` mock with `toHaveReceivedCommandWith`, v8 coverage (100%), and `tsc --noEmit` with the library's compiler options. Not run on Node 26 | Tested (Node 22 only) |
| eslint 10, typescript-eslint 8, prettier 3 | Dev dependencies | Declared `engines` allow Node 26 (eslint `>=24`, prettier `>=14`, typescript-eslint `>=21.1.0`). Not run on Node 26 | `npm view` engines |
| `@types/node` | DSC already uses `^26.6.6` and the library `^26.6.6` | Types for Node 26 exist and satisfy Vitest's peer range | DSC and library `package.json` |
| Library `@govuk-one-login/mobile-wallet-mdoc-builder` | Dependency | `engines.node >=22`. Its own CI uses Node 22 and 24 only (C14). Node 26 run not done | Library `package.json` and workflows |
| Powertools logger (`@aws-lambda-powertools/logger`) 2.37.0, Ajv 8.20.0 | Lambda dependencies | No `engines` field declared. Not run on Node 26 | `npm view` |
| Dynatrace layer | n/a | Excluded from the design (requirement 8) | Plan |

Summary: one hard blocker for the tooling (SAM CLI version, C1), and several items declared compatible but not run on Node 26. The implementation phase must run the full CI on Node 26 early (first step of the implementation outline).

## 4. Target layout of `mdoc-issuer/`

| Path | Mirrors DSC | Notes |
|---|---|---|
| `package.json` | Partly (library style for tests and tooling) | `"name": "mdoc-issuer"`, `private: true`, `type: module`. Scripts: `test` = `vitest run`, `test:cov` = `vitest run --coverage` (the name the shared CI job expects, as in DSC), `lint`, `lint:fix`, `format`, `format:check` (`prettier --check .`), `typecheck` (`tsc --noEmit`), `verify` (lint + format:check + typecheck + test, as the library), `checkov`, plus `local` (starts the local Lambda server, `07` section 7), `verify:credential` (decodes and verifies a credential, `07` section 8.1), `lib:local`, `lib:local:packed`, `lib:rebuild`, `lib:reset`, `lib:info` (12 section 4). `engines.node`: `>=22.12.0` so a laptop on Node 22.12 or later still works with `engine-strict=true` (C5), while CI and the Lambda run Node 26. Dev dependencies: `vitest`, `@vitest/coverage-v8`, `typescript` (6.0.3 as the library), `@types/node`, `eslint`, `typescript-eslint`, `prettier`, `aws-sdk-client-mock`, `aws-sdk-client-mock-vitest`. Exact versions for the new direct dependencies. DSC's `overrides` block is copied only if the same advisories apply |
| `package-lock.json` | Yes | Generated with `npm install --ignore-scripts`. Must never contain a `file:` library entry (guard in 12 section 5) |
| `.nvmrc` | Changed | `26` (DSC has `lts/jod` = Node 22; the library uses an exact `22.22.2`). A floating `lts/*` is not used because it would move to the next LTS silently |
| `.npmrc` | Yes | `engine-strict=true`, `ignore-scripts=true`, `minReleaseAge=7d` (as DSC) |
| `.gitignore` | Yes + 1 | DSC list (`.aws-sam/`, `node_modules/`, `*.pem`, `coverage/`, `samconfig.toml`) plus `.local-library-info` |
| `eslint.config.js`, `tsconfig.json`, `.prettierignore` | Library style (D16) | Copy the library's: ESLint flat config with `strictTypeChecked` (type-aware, `parserOptions.project: true`), ignores for `.aws-sam/`, `coverage/`, `node_modules/`; `tsconfig.json` with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedModules`, `moduleResolution: bundler`, target and lib adjusted so that the esbuild `Target: es2020` build still works (ES2023 type-checking with an es2020 emit is allowed because esbuild does the down-levelling, to be confirmed); `.prettierignore` adds `.aws-sam/` and `coverage/` to the library's two lines |
| `.prettierrc.cjs` | Not copied | The library has no Prettier config file (defaults). DSC uses single quotes and width 120. Proposed: follow the library defaults (OQ-5.9) |
| `vitest.config.ts` | Library style | `environment: node`, `include: ['src/**/*.test.ts', 'tests/**/*.test.ts']`, coverage `provider: v8`, reporters `text` and `lcov` (Sonar reads `coverage/lcov.info`), `include: ['src/**/*.ts']`, `exclude` tests, thresholds (proposed 100, OQ-5.9). No transform workarounds: Vitest handles ESM and the library resolves, as tested (C13). `tests/component`-style bundle test is optional (below) |
| `sonar-project.properties` | Yes | `sonar.organization=govuk-one-login`, `sonar.projectKey=mdoc-issuer`, `sonar.projectName=mobile-wallet-mdoc-issuer`, `sonar.sources=src,template.yaml`, `sonar.tests=src,tests`, `sonar.test.inclusions=**/*.test.ts`, `sonar.exclusions=**/*.test.ts`, `sonar.javascript.lcov.reportPaths=coverage/lcov.info`, `sonar.typescript.tsconfigPaths=tsconfig.json`, `sonar.language=ts`, `sonar.newCode.referenceBranch=main` (DSC settings plus the library's test settings; the library's `sonar.pullrequest.*` lines are not used because the shared workflow sets them). The SonarCloud project has to be created before the first scan (section 9) |
| `template.yaml` | Yes, adapted (Task 6) | Runtime `nodejs26.x`, arm64, fixed function name and role name (D4, D11), no Dynatrace layer or secrets, `Environment` allows `staging`, esbuild metadata as DSC |
| `src/`, `tests/` | Library style | Modules under `src/<module>/` each with a barrel `index.ts`, co-located unit tests `<file>.test.ts`, and `<file>.encoding.test.ts` where the real library (not a mock) is exercised. `tests/` holds handler-level tests and the contract tests (schema examples from `schema/examples/`, request and response validation, no PII in logs sentinel test). Only the barrel is imported across modules, and AWS SDK clients sit behind one adapter module so SDK types do not leak, as the library does for `cbor2` (library `AGENTS.md`). Optional, mirrors the library's `test:component`: a `test:bundle` script that bundles the handler with esbuild as SAM does and invokes the bundle, to catch bundling-only failures |
| `local/` | New | The local Lambda server (`07` section 7). Excluded from the esbuild entry point, from `template.yaml`, and from Sonar coverage thresholds only if justified (OQ-5.9 says 100%: tests for the server are small and are expected) |
| `schema/` | New | Request and response JSON Schemas and `examples/` (`03-lambda-contract.md` section 2) |
| `README.md` | Yes | Same sections as DSC, plus local library usage (12) |

## 5. File-by-file change list

### 5.1 New files (all under `mdoc-issuer/` except where shown)

| File | Change |
|---|---|
| `mdoc-issuer/**` (section 4) | Create the project |
| `.github/scripts/check-no-local-library-refs.sh` | New guard script (rules in 12 section 5) |

### 5.2 Existing files to change

| File | Change | Detail |
|---|---|---|
| `.github/workflows/pull-request-checks.yml` | Add a filter, an output and four jobs; extend the aggregate | See 6.1 |
| `.github/workflows/push-to-main.yml` | Add a filter, an output and two jobs | See 6.2 |
| `.github/workflows/dev-deploy.yml` | Add a dispatch option and a deploy job | See 6.3 |
| `quality-gate.manifest.json` | Add a service entry | See 7 |
| `.github/dependabot.yml` | Add an npm entry for `/mdoc-issuer` | See 8 |
| `.pre-commit-config.yaml` | Add a block of local hooks for `mdoc-issuer` and the guard hook | See 8 |
| `README.md` (root) | Add `mdoc-issuer` to the service list (line 7 lists `document-signing-certificate-issuer`) and mention the library dependency | Docs only |
| `.github/CODEOWNERS` | No change needed (C10). Add explicit lines only if the owners of `mdoc-issuer/` or its schema should differ from `*` | |
| `cog.toml` | No change (C11). Scope `mdoc-issuer` needs no registration | |
| `.github/workflows/_reusable-*.yml` | No change. Pass `sam-version` as an input (C1) | |
| `.github/pull_request_template.md` | No change | |
| `.github/workflows/conventional-pr-title-check.yaml` | No change | |

### 5.3 Contract-related additions to existing Java CI (from Task 4)

| Where | Change |
|---|---|
| `pull-request-checks.yml` and `push-to-main.yml`, `example-cri` filter | Add `mdoc-issuer/schema/**` so that a schema change runs the Java CRI jobs (so the Java contract test runs) |
| `pull-request-checks.yml` and `push-to-main.yml`, `mdoc-issuer` filter | Also include `example-credential-issuer/src/main/java/**/credential/mdoc/**` and the Java contract test path if the Lambda should re-run when the Java side that produces requests changes. Optional, to be settled with the Java change (Task 11) |

## 6. Workflow changes in detail

Naming follows the DSC jobs (`dsc-issuer-*`).

### 6.1 `pull-request-checks.yml`

1. In `detect-changes`, add the output `mdoc-issuer: ${{ steps.filter.outputs.mdoc-issuer == 'true' || steps.filter.outputs.shared == 'true' }}` and the filter:
   ```yaml
   mdoc-issuer:
     - 'mdoc-issuer/**'
     - '.github/scripts/check-no-local-library-refs.sh'
   ```
   And add `'mdoc-issuer/schema/**'` to the existing `example-cri` filter (5.3).
2. Jobs:
   ```yaml
   mdoc-issuer-conventional-commits:
     name: mdoc Issuer - Check conventional commits
     needs: detect-changes
     if: ${{ needs.detect-changes.outputs.mdoc-issuer == 'true' }}
     permissions:
       contents: read
     uses: ./.github/workflows/_reusable-conventional-commits.yml

   mdoc-issuer-code-analysis:
     name: mdoc Issuer - Code analysis
     needs: detect-changes
     if: ${{ needs.detect-changes.outputs.mdoc-issuer == 'true' }}
     permissions:
       contents: read
     uses: ./.github/workflows/_reusable-node-ci.yml
     with:
       working-directory: ./mdoc-issuer
       node-version-file: mdoc-issuer/.nvmrc
       format-check-script: format:check
       coverage-script: test:cov
       run-sonar: true
       sonar-report-path: mdoc-issuer/.scannerwork/report-task.txt
       run-checkov: true
       checkov-file: mdoc-issuer/template.yaml
     secrets:
       SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
   ```
   Same as DSC, plus (OQ-5.3, library practice) `lint-script: lint` and `build-script: typecheck`. The reusable job's `build-script` input runs `npm run <script>` after `npm ci`, and a typecheck needs no other input. The coverage script `test:cov` runs Vitest.
3. Added jobs (OQ-5.2 decided: yes):
   ```yaml
   mdoc-issuer-validate-and-build:
     name: mdoc Issuer - Validate and build SAM template
     needs: detect-changes
     if: ${{ needs.detect-changes.outputs.mdoc-issuer == 'true' }}
     permissions:
       contents: read
     uses: ./.github/workflows/_reusable-sam-validate.yml
     with:
       working-directory: ./mdoc-issuer
       sam-version: 1.174.1
       run-checkov: false   # already run in code-analysis
   ```
   `_reusable-sam-validate.yml` does not set up Node for a plain SAM build unless `node-utils-directory` is given, and esbuild needs Node. So either pass `node-utils-directory: ./mdoc-issuer` and `node-version-file: mdoc-issuer/.nvmrc`, which also runs `npm ci` there, or add a small input to the reusable workflow. This detail is to be settled in the implementation phase.
   ```yaml
   mdoc-issuer-no-local-library:
     name: mdoc Issuer - No local library references
     needs: detect-changes
     if: ${{ needs.detect-changes.outputs.mdoc-issuer == 'true' }}
     runs-on: ubuntu-24.04
     permissions:
       contents: read
     steps:
       - uses: actions/checkout@<same pinned SHA as the other workflows>
       - run: bash .github/scripts/check-no-local-library-refs.sh
   ```
4. Add all the new PR job ids (`mdoc-issuer-conventional-commits`, `mdoc-issuer-code-analysis`, `mdoc-issuer-validate-and-build`, `mdoc-issuer-no-local-library`) to `pr-checks-complete.needs`. A job missing from `needs` would not be enforced by the required status check.

### 6.2 `push-to-main.yml`

1. Add the `detect-changes` output and filter as in 6.1 (including `github.event_name == 'workflow_dispatch'` in the output expression, as the other services do).
2. Jobs, copied from DSC:
   ```yaml
   mdoc-issuer-code-analysis:
     name: mdoc Issuer - Code analysis
     needs: detect-changes
     if: ${{ needs.detect-changes.outputs.mdoc-issuer == 'true' }}
     permissions:
       contents: read
     uses: ./.github/workflows/_reusable-node-ci.yml
     with:  # same inputs as 6.1
     secrets:
       SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}

   mdoc-issuer-deploy:
     name: mdoc Issuer - Deploy
     needs: [detect-changes, mdoc-issuer-code-analysis]
     if: ${{ always() && needs.detect-changes.outputs.mdoc-issuer == 'true' && needs.mdoc-issuer-code-analysis.result == 'success' }}
     permissions:
       id-token: write
       contents: read
     uses: ./.github/workflows/_reusable-sam-deploy.yml
     with:
       working-directory: ./mdoc-issuer
       setup-node: true
       node-version-file: mdoc-issuer/.nvmrc
       sam-version: 1.174.1
     secrets:
       AWS_ROLE_ARN: ${{ secrets.BUILD_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN }}
       ARTIFACT_BUCKET_NAME: ${{ secrets.BUILD_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME }}
       SIGNING_PROFILE_NAME: ${{ secrets.BUILD_SIGNING_PROFILE_NAME }}
   ```
   The guard job from 6.1 should also run here before the deploy (add it to `needs` of `mdoc-issuer-deploy`).
3. Secret names follow the DSC pattern (`BUILD_DSC_ISS_*`). The `MDOC_ISSUER` names are working names (section 9).

### 6.3 `dev-deploy.yml`

1. Add `mdoc-issuer` to the `service` options.
2. Add the job:
   ```yaml
   mdoc-issuer-deploy:
     name: mdoc Issuer - Deploy to dev
     if: ${{ inputs.service == 'mdoc-issuer' }}
     permissions:
       id-token: write
       contents: read
     uses: ./.github/workflows/_reusable-sam-deploy.yml
     with:
       working-directory: ./mdoc-issuer
       gitRef: ${{ inputs.gitRef }}
       setup-node: true
       node-version-file: mdoc-issuer/.nvmrc
       sam-version: 1.174.1
     secrets:
       AWS_ROLE_ARN: ${{ secrets.DEV_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN }}
       ARTIFACT_BUCKET_NAME: ${{ secrets.DEV_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME }}
       SIGNING_PROFILE_NAME: ${{ secrets.DEV_SIGNING_PROFILE_NAME }}
   ```
3. This is how the dev rollout happens in CI (C8). It builds from the lockfile, so it always uses the published, pinned library.

## 7. `quality-gate.manifest.json`

Add a service entry modelled on the DSC entry, with the same four gates and the same `check-types`, but pointing at the real files and jobs (C3):

```json
{
  "service-tag": "mdoc-issuer",
  "quality-gates": [
    { "phase": "pre-merge", "provider": "GitHub",
      "config": { "file": ".github/workflows/pull-request-checks.yml", "path": "jobs.mdoc-issuer-conventional-commits" },
      "check-types": ["code style and linting"] },
    { "phase": "pre-merge", "provider": "GitHub",
      "config": { "file": ".github/workflows/pull-request-checks.yml", "path": "jobs.mdoc-issuer-code-analysis" },
      "check-types": ["code style and linting", "unit test coverage", "unit", "code quality", "secret scanning", "vulnerability detection"] },
    { "phase": "pre-upload", "provider": "GitHub",
      "config": { "file": ".github/workflows/push-to-main.yml", "path": "jobs.mdoc-issuer-code-analysis" },
      "check-types": ["unit test coverage", "unit", "code quality", "code style and linting", "secret scanning", "vulnerability detection"] },
    { "phase": "pre-upload", "provider": "GitHub",
      "config": { "file": ".github/workflows/push-to-main.yml", "path": "jobs.mdoc-issuer-deploy" },
      "check-types": ["code style and linting"] }
  ]
}
```

Decided (OQ-5.1): the new entry uses the correct, existing workflow files and job ids, as above, and does not copy the stale style. The existing stale entries are not touched by this work.

## 8. Dependabot, pre-commit and commit conventions

### 8.1 `.github/dependabot.yml`

Add an npm entry for `/mdoc-issuer`, copied from the DSC entry: weekly Monday 06:00, `cooldown.default-days: 7`, label `dependencies`, `commit-message.prefix: chore`, `open-pull-requests-limit: 5`, `versioning-strategy: increase`, group `npm-updates` for minor and patch. One change for the library:

- `@govuk-one-login/mobile-wallet-mdoc-builder` is a 0.x package, where a minor bump may change behaviour (for example removing `keyAuthorizations`, 08 section 3.1). Grouped minor updates could change the credential bytes without anyone deciding to. Decided (OQ-5.4: yes): in this entry add `ignore` for that dependency with `update-types: ["version-update:semver-minor", "version-update:semver-major"]`, so only patches arrive automatically and a deliberate bump follows the cutover steps in 12 section 8. A bump PR that does arrive must run the full suite, which it does.
- Github-actions entries need no change.

### 8.2 `.pre-commit-config.yaml`

Add, in the style of the `dsc-*` hooks (hook ids and display names follow the pattern):

| Hook id | Entry | `files` | Stage |
|---|---|---|---|
| `mdoc-issuer-eslint-ts` | `bash -c 'cd mdoc-issuer && npm run lint'` | `^mdoc-issuer/.*\.(ts\|md)$` | pre-commit |
| `mdoc-issuer-prettier-ts` | `bash -c 'cd mdoc-issuer && npm run format:check'` | `^mdoc-issuer/.*\.(ts\|md\|yaml)$` | pre-commit |
| `mdoc-issuer-vitest-tests` | `bash -c 'cd mdoc-issuer && npm run test'` | `^mdoc-issuer/.*\.ts$` | pre-push |
| `mdoc-issuer-typecheck` (as the library) | `bash -c 'cd mdoc-issuer && npm run typecheck'` | `^mdoc-issuer/.*\.ts$` | pre-commit |
| `mdoc-issuer-checkov` | `bash -c 'cd mdoc-issuer && npm run checkov'` | `^mdoc-issuer/template.yaml` | pre-commit |
| `mdoc-lambda-no-local-library` (see 12 section 5) | `bash .github/scripts/check-no-local-library-refs.sh` | `^mdoc-issuer/(package\.json\|package-lock\.json)$` | pre-commit |

The id in 12 section 5 was written with the working directory name and is renamed to `mdoc-issuer-no-local-library` for consistency.

### 8.3 Conventional commits

- Types: `feat, fix, chore, docs, style, refactor, test, build, ci, perf, revert` (from the pre-commit args).
- Scope: `mdoc-issuer` for changes to the Lambda (matches `example-cri`, for example `feat(mdoc-issuer): add request validation`). Changes to the Java side use `example-cri`. Cross-service workflow changes use `ci` with no scope or `ci(mdoc-issuer)`.
- PR titles are checked by `amannn/action-semantic-pull-request` with no scope restrictions. `cog.toml` needs nothing.
- The check `cog check --from-latest-tag` is in the repository's reusable workflow and applies to every PR that touches `mdoc-issuer/`.

## 9. Secrets, variables and external setup (not in the repo)

Names are working names, copied from the DSC pattern. Values come from the infra pipeline stack outputs (Task 6) and are entered by hand in GitHub. Nothing was checked in GitHub or AWS.

| Item | Needed by | Source |
|---|---|---|
| `BUILD_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN` | push-to-main deploy | Output of the build `wallet-mdoc-issuer-pipeline` stack (GitHub Actions role) |
| `BUILD_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME` | push-to-main deploy | Same stack, artifact source bucket |
| `DEV_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN` | dev-deploy | Dev pipeline stack |
| `DEV_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME` | dev-deploy | Dev pipeline stack |
| `BUILD_SIGNING_PROFILE_NAME`, `DEV_SIGNING_PROFILE_NAME` | Both deploys | Already exist (used by DSC) |
| `SONAR_TOKEN` | Sonar | Already exists |
| SonarCloud project `mdoc-issuer` in organization `govuk-one-login` | Sonar | Created by a Sonar admin before the first scan |
| Branch protection required check | Merging | `pr-checks-complete` is already the single required check. Verify it is required (not checked) |

Staging and integration need no GitHub secrets, because the build pipeline promotes (D5).

## 10. Tests and gates this adds (summary)

PR: conventional commits, format check, unit tests with coverage, Sonar quality gate, Checkov, no-local-library guard, SAM validate and build on Node 26, and the Java CRI jobs when `mdoc-issuer/schema/**` changes. Push to main: the same analysis, then the deploy upload. After deployment: the dev smoke check (Task 8).

## 11. Decisions and open items from this task

Decided by the user (recorded as D17 in `01-requirements-and-decisions.md`):

| ID | Item | Decision |
|---|---|---|
| OQ-5.1 | Manifest entry style | The new entry is correct: it points at the existing workflow files and job ids (section 7). The stale existing entries stay out of scope |
| OQ-5.2 | PR-time `sam validate` and `sam build` job on Node 26 | Yes (section 6.1) |
| OQ-5.3 | Run lint and typecheck in CI | Yes (`lint-script: lint`, `build-script: typecheck`) |
| OQ-5.4 | Dependabot ignores minor and major updates of the 0.x library | Yes (8.1) |
| OQ-5.5 | SAM CLI version for the new jobs | The newest stable release: `1.174.1` (published 2026-11-25, the latest GitHub release and not a pre-release). It is newer than 1.173.0, the first with `nodejs26.x`. Not run here |
| OQ-5.9 | Library's 100% coverage threshold and Prettier defaults | Yes, follow the library |

Still open:

| ID | Item | Recommendation | Owner | Blocks |
|---|---|---|---|---|
| OQ-5.5a | Trial-run `1.174.1` with `sam validate` and `sam build` for `nodejs26.x` before relying on it (not installed here). If it fails, use the newest version that passes | First step of the implementation outline | Implementer | Workflows |
| OQ-5.6 | GitHub secret names and the SonarCloud project need creating, and `pr-checks-complete` needs checking in branch protection | Checklist CL-G01 to CL-G03 | Platform team | First deploy |
| OQ-5.7 | Full CI run on Node 26 (Vitest, eslint, setup-node `26`, the library which its own CI never runs on 26, Powertools, Ajv) | First step of the implementation outline | Implementer | Implementation phase 1 |
| OQ-5.8 | Whether any Java test runs inside a container that cannot see `mdoc-issuer/schema/` (`Dockerfile.test`, integration tests) | Check when writing the Java contract test | Implementer | Java contract test |
