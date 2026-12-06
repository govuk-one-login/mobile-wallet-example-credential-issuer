# 11 Implementation outline

Status: Reviewed (Task 11, ready for sign-off). Written in Task 10. This is the dependency-ordered outline from which a later implementation plan is written. It is not that plan. It contains no code.
Depends on checklist results: yes. Each step lists the checklist items and register rows (`10`) that block it.

Rules that apply to every step (from the project conventions and this plan):
- After each step the implementing agent stops for review. The suggested commit message is text for the user to review and run. The agent never commits, pushes or changes git state.
- TDD in the Lambda (D16, D17): tests are written first, in small independent pieces. Coverage threshold 100% unless a reason is agreed in review (`10` I-09). `npm run verify` is the gate in `mdoc-issuer/`. Gradle `build` (including Spotless) is the gate in the Java CRI.
- The agent runs no AWS commands. Platform work in the infra repo (Terraform and a manual apply) is done by a person. The steps say which.
- Conventional Commits, scope `mdoc-issuer` for the Lambda, `example-cri` for the Java CRI, `ci` for workflows (`05` 8.3). The infra repo has its own conventions, to be followed there.
- Never use `--no-verify`. Never commit a `file:` reference to the library (`12` section 5).

## 1. Dependency overview

```mermaid
flowchart TD
  P0["Phase 0: prerequisites and checks"] --> P1["Phase 1: Lambda code"]
  P0 --> P3a["3.1 key policy change"]
  P1 --> P2["Phase 2: Lambda template, tooling, CI"]
  P2 --> P3b["3.2 to 3.4 infra, secrets, first deploy"]
  P3a --> P3b
  P1 -- "schema (step 1.2)" --> P4["Phase 4: Java CRI changes"]
  P3b --> P5["Phase 5: rollout"]
  P4 --> P5
  P5 --> P6["Phase 6: optional and later"]
```

What can run in parallel: Phase 1 and the first half of Phase 4 (after step 1.2 fixes the schema), step 3.1 with Phases 1 and 2, and the Platform tasks in step 3.2 with Phases 1 to 4.

## 2. Phase 0: prerequisites and checks (no code)

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 0.1 | Close the "Before" checklist items that decide the design | Results pasted into `09` for CL-P01 to CL-P05, CL-P07 to CL-P10, CL-K01 to CL-K10 (K04 in a sandbox), CL-L01, CL-L02, CL-N01 to CL-N04, CL-A01, CL-A02 | Access to the four accounts (Platform) | Every "Before" row has a result. R-01 to R-03, R-05 to R-07, R-09 to R-11 are marked closed or raised as a decision | Yes. User reviews differences and decides on any fallback (D4, D6) | `docs: record aws verification results` |
| 0.2 | Answer the open questions that block code | User answers to OQ-8.7 to OQ-8.9 and OQ-6.5 (after CL-P04 and CL-P05) | 0.1 for OQ-6.5 | Register section 1 empty | Yes | `docs: record remaining design decisions` |
| 0.3 | Prove the toolchain on Node 26 locally, before building on it | A throwaway trial (not committed) of SAM CLI 1.174.1 with `sam validate` and `sam build` on a `nodejs26.x` template with esbuild (CL-G04) | None | CL-G04 has a result. If it fails, pick the newest SAM that passes | Yes, short | none (no files) |

## 3. Phase 1: the Lambda code (`mdoc-issuer/`)

Everything below is TDD, in this order. Names of modules are working names. All of Phase 1 uses the library `0.2.0` pinned exactly (D18), or the local build through `12` when a library change is being tried.

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 1.1 | Project skeleton and tooling | `mdoc-issuer/` with `package.json` (scripts per `05` section 4), `.nvmrc` 26, `.npmrc`, `tsconfig.json`, `vitest.config.ts` (thresholds per D17), ESLint, Prettier, `.gitignore`, `sonar-project.properties`, lockfile created with the latest Vitest 5.1.x (`10` I-08), the library pinned `0.2.0` exactly, an empty handler and one passing test | 0.3. R-14 for Node 26 CI (checked at step 2.3) | `npm run verify` passes on Node 22.12 or later locally | Yes | `feat(mdoc-issuer): add project skeleton and tooling` |
| 1.2 | The contract | `schema/simple-mdoc-request.v1.schema.json`, `schema/simple-mdoc-response.v1.schema.json`, `schema/examples/` (success and one request per error), schema contract tests (L3, `07` section 5) | 1.1 | Examples validate. Every rejection case in `07` section 5 is covered | Yes. This is the interface Phase 4 depends on | `feat(mdoc-issuer): add request and response schemas` |
| 1.3 | Pure modules | Version check first, request validation (schema plus code checks), date parsing and calendar check, Base64 checks, mapping to `MdocBuilderInput` (namespaces, element order, `dateFormat`, TTL to `validUntil`), response and error builders, structured logging with redaction (`03` sections 4, 5, 9; `07` section 3) | 1.2 | Unit tests (L1) for every case in `07` section 3 | Yes | `feat(mdoc-issuer): add request validation and mapping` |
| 1.4 | Signing | KMS signing callback (SHA-256 digest, `DIGEST`, `ECDSA_SHA_256`, full key ARN), DER to 64-byte `r\|\|s` with the vector set in `07` section 3, KMS error tagging for classification, Lambda KMS client with no SDK retries and a 2 s timeout | 1.1 | Unit tests with the DER vectors and the mocked KMS client | Yes | `feat(mdoc-issuer): add kms signing callback` |
| 1.5 | Handler and the self-verification test | The handler wiring (version check, validation, `buildMdoc`, error classification into the codes of `03` 5.2), the decode and verify test helper, the self-verification test (`07` section 4), the `verify:credential` script (D21), Base64URL padding assertion (`10` I-04) | 1.3, 1.4 | Handler tests (L2) pass, including the self-verification test and the sentinel PII test | Yes. This is the main correctness review | `feat(mdoc-issuer): add handler and credential verification` |
| 1.6 | Local development | `local/` server implementing the invoke path, `LOCAL_KMS_ENDPOINT` honoured only when `MDOC_ISSUER_LOCAL=true` (with the unit test), fault switches (OQ-8.10), `npm run local`, README section | 1.5 | Local server tests. Manual run against `localAwsUp` and local-kms with the existing local key (`07` 7.1) | Yes | `feat(mdoc-issuer): add local lambda server` |
| 1.7 | Bundle test (optional, `07` L7) | `tests/bundle/` test that bundles with the same esbuild settings as the template and invokes the bundle | 1.5 | Test passes | Yes | `test(mdoc-issuer): add bundle test` |

## 4. Phase 2: Lambda template, tooling and CI

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 2.1 | The SAM template | `mdoc-issuer/template.yaml` per `06` section 6 (parameters including `staging`, mappings, globals, explicit role with boundary, function, log group, VPC config, esbuild metadata, Checkov skips), reserved concurrency 10, no alarms, no Dynatrace | 1.5. R-01, R-04, R-06, R-07, R-09, R-10 closed in step 0.1 | `sam validate`, `sam build` (SAM CLI 1.174.1) and Checkov pass. Invariants N1 to N5 and N11 hold on paper | Yes | `feat(mdoc-issuer): add sam template` |
| 2.2 | Guard and local hooks | `.github/scripts/check-no-local-library-refs.sh` (rules in `12` section 5), pre-commit hooks (`05` 8.2), `lib:*` scripts (`12` section 4) with tests of the guard on good and bad fixtures | 1.1 | Guard fails on each forbidden pattern and passes on the real files. `I-02` closed | Yes | `ci(mdoc-issuer): add local library guard and hooks` |
| 2.3 | PR workflows and repository config | `pull-request-checks.yml` jobs and filters (`05` 6.1), the `example-cri` filter addition for the schema, `quality-gate.manifest.json` entry (`05` 7), `dependabot.yml` entry with the library ignore rule (`05` 8.1), root `README.md` service list entry. The `push-to-main` and `dev-deploy` jobs are NOT added yet (they need secrets, step 3.3) | 2.1, 2.2. R-13 for the SonarCloud project | A PR touching `mdoc-issuer/` runs the new jobs green on Node 26 (CL-G05). `pr-checks-complete` includes them | Yes | `ci(mdoc-issuer): add pull request checks and tooling config` |

## 5. Phase 3: infrastructure, grants and the first deploy

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 3.1 | Key policy statement (build account) | The `AllowMdocIssuerLambdaToSign` statement in `document-signing-certificate-issuer/template.yaml` (`04` 5.1), exact role names and account IDs | 0.1: R-01, R-02, R-03 closed (CL-K01, CL-K04, CL-K10, CL-P04). Can run in parallel with Phases 1 and 2 | Checkov and the existing DSC tests pass. After merge the build pipeline redeploys, and CL-K02 shows the statement. The two ECS statements are unchanged | Yes | `feat(dsc-issuer): allow mdoc issuer lambda to sign with the document signing key` (scope follows the repo's existing use; see `05` C11) |
| 3.2 | Pipelines (infra repo, by Platform) | The dev and build blocks (`06` 5.1, 5.2) in `env/dev/sam-pipelines.tfvars` and `env/build/sam-pipelines.tfvars`, planned and applied by hand in each account. Staging and integration blocks are step 5.3 and 5.4 | OQ-6.5 and R-10 closed. 0.1 | `terraform plan` shows only the new pipeline stacks. After apply, CL-P06 gives the outputs | Yes, in the infra repo | infra repo convention, for example `feat: add wallet-mdoc-issuer-pipeline to dev and build` |
| 3.3 | Secrets, Sonar, and the deploy jobs | GitHub secrets (`05` section 9), SonarCloud project, then the `push-to-main.yml` and `dev-deploy.yml` jobs (`05` 6.2, 6.3) | 3.2 outputs (CL-P06). R-13 | CL-G01, CL-G03. The next push to main (touching `mdoc-issuer/`) runs the deploy job green | Yes | `ci(mdoc-issuer): add deploy jobs` |
| 3.4 | First deploys | `dev-deploy.yml` for dev, push to main for build. Confirm the function, role, log group, concurrency, alias (CL-L03 to CL-L09). Flag still off | 2.1, 2.3, 3.1, 3.3. R-04, R-05 | CL-L03 to CL-L09 results as expected. CL-K11 (identity half) | Yes | none (deployment, no files) |

## 6. Phase 4: the Java CRI

Works in `example-credential-issuer/`. Starts after step 1.2 fixes the schema. Does not need AWS access, apart from step 4.5 which only edits the template.

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 4.1 | Configuration | `ConfigurationService` additions: `MDOC_ISSUER_LAMBDA_ENABLED` (default false), `MDOC_ISSUER_LAMBDA_FUNCTION_ARN`, `LAMBDA_ENDPOINT` (local and CI only), startup validation (OQ-8.8). Tests | 1.2. OQ-8.8 answered | `./gradlew test` and Spotless | Yes | `feat(example-cri): add mdoc issuer lambda configuration` |
| 4.2 | Lambda client | `MdocIssuerLambdaClient` (name per OQ-8.7): request building, `LambdaClient` with per-attempt 7 s, total 16 s, SDK retries off, the one retry rule (`03` 7.2), error mapping to `MdocException`, response parsing and checking. Unit tests (`07` section 6) | 4.1 | Tests for every row of the retry and error tables | Yes | `feat(example-cri): add mdoc issuer lambda client` |
| 4.3 | Contract test and wiring | The Java contract test against `../mdoc-issuer/schema/` (`07` section 5), `ServicesFactory` selecting the Lambda client or the Java builder from the flag, `SimpleMdocHandler` supplying the DER Base64 certificate from `CertificateProvider`. `I-05` closed | 1.2, 4.2 | Contract test and handler selection tests pass. With the flag off nothing changes | Yes | `feat(example-cri): route simple mdoc to the lambda behind a flag` |
| 4.4 | Local run documentation | README section for running the CRI with the flag on locally (`07` 7.1). A manual local run against step 1.6, including a fault switch | 1.6, 4.3 | A developer can issue a SIMPLE_MDOC locally and see the retry path | Yes | `docs(example-cri): document local run with the mdoc issuer lambda` |
| 4.5 | CRI template | The flag mapping (false everywhere), the two container variables, the `lambda:InvokeFunction` statement (`04` 5.3, `06` 7.2) in `deploy/template.yaml`, Checkov | 4.3. Names settled in `06` section 4 | Checkov passes. Template diff is reviewed against `04` 5.3 | Yes | `feat(example-cri): add mdoc issuer lambda invoke permission and flag` |

## 7. Phase 5: rollout (`02` section 8, `07` section 8)

Each environment repeats the same pattern. A person with access runs the checks. The agent does not.

| Step | Goal | Deliverables | Blocked by | Gate | Review stop | Suggested commit message |
|---|---|---|---|---|---|---|
| 5.1 | Dev | CL-S01 to CL-S04 (direct invoke, version mismatch, validation error, CloudTrail), then set the dev flag to `true` in the template, deploy, CL-S05, CL-S06, CL-K12, CL-K13, then rehearse the rollback (CL-S07) and leave the flag `true` | 3.4, 4.5 | CL-S01 passes before the flag flips. Wallet accepts the credential. Rollback issues a valid Java credential | Yes | `feat(example-cri): enable mdoc issuer lambda in dev` |
| 5.2 | Build | Same as 5.1 without the rehearsal | 5.1, 3.4 | Same | Yes | `feat(example-cri): enable mdoc issuer lambda in build` |
| 5.3 | Staging | Add the staging pipeline entry (`06` 5.3) with the build promotion outputs (CL-P11) and apply. Let the artifact promote. Then CL-S01 to CL-S06 and the flag | 5.2. CL-P11. R-03 (cross-account) | Same. The key policy side for staging is shown by CL-K12 | Yes | infra repo for the entry, then `feat(example-cri): enable mdoc issuer lambda in staging` |
| 5.4 | Integration | Add the integration entry (`06` 5.4) with the staging promotion outputs and apply, then the checks and the flag. Same-account key | 5.3. CL-P11 | Same | Yes | infra repo for the entry, then `feat(example-cri): enable mdoc issuer lambda in integration` |

## 8. Phase 6: optional and later (low priority, any order)

| Item | Source | Depends on | Suggested commit message |
|---|---|---|---|
| Post-sign verification against the certificate | OQ-4.3 (`03` 4.4) | Phase 1 | `feat(mdoc-issuer): verify signature against certificate after signing` |
| Structural equivalence test with the Java builder (fixtures, one Java and one Lambda test) | D8 (`07` section 10) | Phases 1 and 4 | `test: add structural equivalence test for simple mdoc` |
| Move to a library release that omits `keyAuthorizations`, following the cutover steps and re-running the self-verification test | D18, `12` section 8 | A published library release, then the 7 day `minReleaseAge` | `chore(mdoc-issuer): bump mdoc builder library to <version>` |
| `sam local start-lambda` instructions and test | `07` 7.2 | SAM 1.174.1 and Docker | `docs(mdoc-issuer): document sam local usage` |
| Manual dev deploy rehearsal (D13) | `12` 5a | CL-M01 to CL-M04 | none |
| Report the stale entries in `quality-gate.manifest.json` to their owners | `10` A-15 | None | none (not part of this work) |

## 9. Which steps wait for which checks

| Checklist or register item | Steps it blocks |
|---|---|
| CL-P01, CL-P02, CL-P04 (R-01) | 2.1, 3.1, 3.2 |
| CL-K04 (R-02) | 3.1 |
| CL-K10, CL-N02 (R-03) | 3.1, 5.1, 5.3 |
| CL-L01 (R-04) | 2.1, 3.4 |
| CL-N01 to CL-N04 (R-05) | 3.4, 5.1 |
| CL-L02 (R-06) | 2.1 |
| CL-P05, OQ-6.5 | 3.2 |
| CL-A01 (R-09) | 2.1 |
| CL-P08 (R-10) | 2.1, 3.2 |
| CL-P06, CL-P11 (R-08) | 3.3, 5.3, 5.4 |
| CL-G01 to CL-G03 (R-13) | 2.3, 3.3 |
| CL-G04, CL-G05 (R-14) | 0.3, 1.1, 2.3 |
| OQ-8.7, OQ-8.8, OQ-8.9 | 4.1, 4.2, Phase 5 |

## 10. Definition of done for the whole work

- `mdoc-issuer` deployed in dev, build, staging and integration, with the flag `true` in each and the smoke checks passed, or a recorded reason for any environment left `false`.
- The Java builder still works with the flag `false` in every environment (rehearsed in dev).
- Every row in `10` sections 1 and 2 is closed or consciously carried forward by the user.
- The checklist in `09` has a result and a date for every row that applied.
