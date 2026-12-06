# 10 Risks and open questions

Status: Reviewed (Task 11, ready for sign-off). Written in Task 10. Every unresolved item in the design is listed here with an owner, what it blocks, and how it is closed. Items answered by the user are in the decision register (`01-requirements-and-decisions.md`, D1 to D21) and are not repeated except where a check can still change them.
Depends on checklist results: yes. Most rows close when the matching checklist items in `09-aws-verification-checklist.md` have results.

Owners: **User** (the person who owns the design decisions), **Implementer** (whoever builds the phase in `11`), **Platform** (the team that owns the infra repo, the pipelines and the shared AWS accounts), **Library** (maintainers of the mdoc builder library). "Blocks" names the step in `11-implementation-outline.md`.

## 1. Needs a decision from the user

| ID | Item | Recommendation | Source | Blocks | How it closes |
|---|---|---|---|---|---|
| OQ-8.8 | Fail CRI startup when the flag is on and the function ARN is missing | Yes | `02` 4 | Step 4.1 | User answer |
| OQ-8.7 | Name of the Java client class and the interface it shares with the Java builder (`MdocIssuerLambdaClient` is a working name) | Settle during step 4.2 | `02` 10 | Step 4.2 | Implementer proposes in the review |
| OQ-8.9 | Who triggers the environment flag flips, and when | No scheduling beyond the order in `02` section 8 | `02` 10 | Phase 5 | User answer |
| OQ-6.5 | `allowed_services` for the new pipeline: `["Lambda","EC2"]` | Confirm after CL-P04 and CL-P05 | `06` 11 | Step 3.2 | Checklist result, then the Platform owner confirms |

## 2. Waiting for a checklist result (could change the design)

| ID | Item | Checklist | If it fails | Owner | Blocks |
|---|---|---|---|---|---|
| R-01 | Fixed role name (D4) needs `CAPABILITY_NAMED_IAM` in the pipeline deploy action and a boundary that allows it | CL-P01, CL-P02, CL-P04 | D4 falls back to the `ArnLike` pattern on the generated role name (`06` 7.1). A new decision for the user | Platform, then User | Step 2.1 (template), 3.1 |
| R-02 | A key policy with a root principal plus an `aws:PrincipalArn` condition on a role that does not exist deploys ahead of the role | CL-K04 | Key policy must follow the role, or name the role as principal. `04` 4.2 and 7 change | Implementer | Step 3.1 |
| R-03 | Cross-account `kms:Sign` is not blocked by an organisation policy, the permissions boundary or the `kms` endpoint policy in dev and staging | CL-K10, CL-P04, CL-N02 | Change in the owning stack, or a decision on the signing route (D3, D4) | Platform | Steps 3.1, 5.1 |
| R-04 | `nodejs26.x` is accepted in `eu-west-2` by Lambda and by the pipeline's CloudFormation | CL-L01 and the first deploy (CL-L03) | Fall back to `nodejs24.x` and record a "needs decision" against D6. The library supports Node 22 and later | Implementer | Step 3.4 |
| R-05 | `lambda` and `kms` interface endpoints exist and are reachable from the CRI and the Lambda in all four accounts (repo says enabled, `06` I5) | CL-N01 to CL-N04 | Infra change in the VPC stack (`base-stacks`) | Platform | Steps 3.4, 5.1 |
| R-06 | Lambda concurrency headroom for reserved concurrency 10 | CL-L02 | Lower the value or request a quota increase | Platform | Step 2.1 |
| R-07 | The permissions boundary allows what the role needs, and the deployed code signing config accepts the artifact without the Dynatrace profile | CL-P04, CL-P07 | Boundary change or a different `allowed_services`; code signing fix | Platform | Steps 2.1, 3.4 |
| R-08 | Pipeline output names and values are as assumed (secrets and downstream tfvars) | CL-P06, CL-P11 | Adjust the secrets and tfvars blocks | Platform | Steps 3.3, 5.3, 5.4 |
| R-09 | The platform audit hooks (Lambda audit hook, infrastructure audit hook) have rules `mdoc-issuer` must satisfy | CL-A01 | Add the property to the template spec (`06` 6) | Implementer | Step 2.1 |
| R-10 | The names `wallet-mdoc-issuer`, `wallet-mdoc-issuer-pipeline`, `mdoc-issuer-<env>`, `mdoc-issuer-<env>-lambda-role` are free in all accounts | CL-P08 | Rename (affects `01` D19, `06` 4) | Platform | Steps 2.1, 3.2 |
| R-11 | The dev account has its own `wallet-doc-sign-cert` key and bucket that the CRI does not use, and nothing else depends on them | CL-K09 | Update `04` section 2 | Platform | None (documentation) |
| R-12 | Manual `sam deploy` to dev (D13) may be blocked by Lambda code signing (`Enforce`), developer permissions or a stack policy | CL-M01 to CL-M04, CL-P07 | The manual route is limited to the personal-stack or `dev-deploy.yml` route | Platform | None (convenience only) |
| R-13 | GitHub secrets, `pr-checks-complete` as a required check, and the SonarCloud project | CL-G01 to CL-G03 | Create or fix them | Platform | Steps 3.3, 2.3 |
| R-14 | SAM CLI 1.174.1 accepts `nodejs26.x` for `sam validate` and `sam build`, and the whole toolchain (Vitest, ESLint, `setup-node` 26, the library, Powertools, Ajv) works on Node 26 | CL-G04, CL-G05 | Use the newest SAM version that passes; fix or pin tools | Implementer | Steps 1.1, 2.1, 2.3 |

## 3. Confirm during implementation (cannot be settled by reading)

| ID | Item | Source | How it closes | Blocks |
|---|---|---|---|---|
| I-01 | `sam build` and `sam local` with a locally linked library (esbuild itself was tested) | `12` OQ-12.2 | Run once in step 1.6 or 2.1 | Nothing, convenience |
| I-02 | The exact `lib:local:packed` script quoting | `12` OQ-12.3 | Write and test the script in step 2.2 | Nothing |
| I-03 | Whether the library's release process allows a pre-release build for early testing in a deployed environment | `12` OQ-12.4 | Ask the Library maintainers when first needed | Nothing |
| I-04 | `asBase64Url()` has no padding for the pinned version | `08` OQ-3.3 | The self-verification test (step 1.5) asserts it | Step 1.5 |
| I-05 | Java tests that run in a container can see `mdoc-issuer/schema/` | `05` OQ-5.8 | Check while writing the Java contract test (step 4.3) | Step 4.3 |
| I-06 | The library's dependencies (`cbor2`, `zod`) load under Vitest without transform workarounds and bundle with `Target: es2020` | `05` C13, `12` section 3 | Tested for the library bundle with esbuild; repeat inside the project in step 2.1 | Step 2.1 |
| I-07 | `tsconfig` target ES2023 for type checking with an es2020 esbuild emit | `05` section 4 | Typecheck and bundle in step 1.1 and 2.1 | Step 1.1 |
| I-08 | A fresh `npm install` of an older exact Vitest pin fails on npm 10.9.8 (peer resolution error) | `05` C15 | Create the first lockfile with the latest Vitest 5.1.x and its matching `@vitest/coverage-v8` | Step 1.1 |
| I-09 | The 100% coverage threshold for the handler, the local server and the Java client | `01` D17 | Set in step 1.1. If the glue code cannot reach it, lower the number in `vitest.config.ts` with a reason, in the same review | Step 1.1 |
| I-10 | Timeout (5 s, 2 s, 7 s) and memory (512 MB) are adequate | `03` OQ-4.4 | Not measured on purpose (D14). Read the dev smoke check duration in step 5.1 | Nothing |

## 4. Accepted risks (decided; recorded so they stay visible)

| ID | Risk | Accepted by | Where decided | Mitigation in the design |
|---|---|---|---|---|
| A-01 | A Lambda failure fails SIMPLE_MDOC issuance, with no fallback to the Java builder | D10 | `01`, `02` 5 | One retry for throttling and timeouts. Rollback is the flag |
| A-02 | Rollback needs a CRI deployment (the flag is in the template) | D19 | `06` 7.2 | Rehearsed once in dev (CL-S07). The Lambda can stay in place |
| A-03 | No alarms for the Lambda. A failure is found by users, logs or the rollout checks | D20 | `04` 10 | Logs, X-Ray, CloudTrail in the key account, smoke checks |
| A-04 | The credential includes `keyAuthorizations` while library 0.2.0 is pinned | D18 | `01`, `08` 3.1 | Matches the Java builder today. Bump to a release without it when published (`12` 8) |
| A-05 | The Lambda is stricter than Java: Latin-1 only, 1 to 150 characters, no empty strings, valid calendar dates, TTL at least 1 | D7, D12 | `03` 4 | Typed `INVALID_REQUEST` or `VALIDATION_FAILED` errors with field paths. A document with a character outside Latin-1 (for example a Welsh name with `ŵ`) fails |
| A-06 | A failed Lambda call wastes one status list index | accepted in Task 2 | `08` 2.5 | Same property already exists in Java after the index call |
| A-07 | The status list expiry and the credential `validUntil` differ by the time between two calls, a little more than in Java | accepted in Task 2 | `08` 2.5 | None needed |
| A-08 | A certificate that does not belong to the key is not detected at issue time | OQ-4.3: verification is nice to have, low priority | `03` | The smoke check (CL-S01) verifies the signature against the certificate once per environment |
| A-09 | The wallet's client timeout is unknown. Worst case the CRI adds about 14 s plus the status list call | OQ-4.5 ignored | `03` 7.1 | Timeouts are explicit and below the ALB idle timeout (60 s) |
| A-10 | No byte-level or structural equivalence test with the Java builder in the first implementation | D8 | `01`, `08` 2.6 | The self-verification test (D21), the library's own byte tests, and the smoke checks. The optional equivalence test is in Phase 6 |
| A-11 | The library has never been run on Node 26 by its own CI (it tests Node 22 and 24) | none (observation) | `05` C14 | The Lambda CI runs on Node 26, step 1.1. A failure is handled by R-14 |
| A-12 | Library `0.x`: a minor bump may change behaviour | D17 (Dependabot ignores minor and major) | `05` 8.1 | A deliberate bump follows the cutover steps in `12` 8 |
| A-13 | The CRI runs one ECS task with no autoscaling set. Reserved concurrency 10 is far above its load | D19 | `02` 5 | Throttling would only follow a very large burst, and retries once |
| A-14 | Terraform for the pipelines is applied by hand per account, so ordering mistakes are possible | none (observation) | `06` 1, 9 | The deployment order in `06` 9 and the outputs checklist (CL-P06, CL-P11) |
| A-15 | The existing `quality-gate.manifest.json` entries for other services point at files that no longer exist | D17 (new entry is correct, stale ones untouched) | `05` C3 | Report to the manifest owners; not part of this work |
| A-16 | The real portrait size in the document store is unknown, so the 6 MB sync limit is only checked against fixtures (82 KB) and the library cap (1.5 MB) | none (observation) | `03` 7.3 | Schema caps the portrait at 2,097,152 Base64 characters, which fits the limit |
| A-17 | A deployment with the CRI sending a schema version no Lambda supports fails closed | D12 | `03` 3 | Deploy order: Lambda first, then CRI. Flag off as the way back |

## 5. Cross-reference check of the plan's 16 hidden dependencies

Each is resolved in a file, or has a register entry above.

| # | Hidden dependency (from the plan) | Where resolved | Register entry |
|---|---|---|---|
| 1 | Fixed RoleName needs `CAPABILITY_NAMED_IAM` and a compatible boundary | `06` I2, 7.1 | R-01 |
| 2 | `aws:PrincipalArn` across accounts needs both halves and the redeploy order | `04` 4, 5, 7 | R-02, R-03 |
| 3 | Existing policies hard-code ECS role ARNs with suffixes. Why the Lambda does not follow | `04` 4.2 | none (explained, D4, D20) |
| 4 | `nodejs26.x` support in SAM, cfn-lint, Checkov, esbuild, setup-node | `05` C1, section 3, `12` 3 | R-04, R-14 |
| 5 | Network: ECS to Lambda endpoint, endpoint policy, Lambda and KMS endpoints in all accounts | `06` I5, I6, `04` 4.1 A9 | R-05 |
| 6 | 6 MB payload limit against portrait size | `03` 7.3 | A-16 |
| 7 | ECS timeout against Lambda timeout, cold starts, reserved concurrency, quotas | `03` 7.1, `06` OQ-6.4, `02` 5 | R-06, I-10, A-09, A-13 |
| 8 | Status list index fetched before the call is wasted on failure | `08` 2.5, `02` 5 | A-06 |
| 9 | Clock and TTL semantics (`credentialTtlSeconds`, `validUntil`) | `08` 2.5, 3.4, `03` 4 | A-07 |
| 10 | Encoding equivalence (StatusSerializer, COSEUnprotectedHeaderSerializer, DigestIDGenerator, CBOREncoder, integers) | `08` 2.3, 2.4, 2.6 | A-10 |
| 11 | CRI integration tests and local dev with the flag off, whether a stub is needed | `07` 6, 7 (no stub needed, D21) | none |
| 12 | PII (names, portrait) in Lambda logs | `03` 9, `07` 3, 5 | none (rule plus sentinel test) |
| 13 | How push-to-main uploads, how the infra pipeline entry maps to repo, stack and path, path filters | `05` 1, 6, `06` 1 to 5 | R-08, R-13 |
| 14 | Integration uses its own key and bucket | `04` 2, 5 | R-03 (key policy check, CL-K03) |
| 15 | Whether the npm package is public, and how Dependabot and `.npmrc` handle it | `08` 3.3, `05` 8.1 | A-12 |
| 16 | Local library install guardrails and cutover | `12` 3 to 8, D13 | R-12, I-01 to I-03 |

## 6. Decisions that were answered (index)

For orientation only. The full text is in `01-requirements-and-decisions.md`.

| Decision | Subject |
|---|---|
| D1 to D12 | Original fixed inputs (scope, invocation, signing, role name, pipeline, runtime, deviations, equivalence test, local library, retry, identity, versioning) |
| D13 | Manual `sam deploy` to dev allowed |
| D14 | Contract choices (TTL bounds, no key ARN allowlist, post-sign verification low priority, retry rule) |
| D15 | Name `mdoc-issuer` |
| D16 | Vitest and the library's conventions |
| D17 | CI/CD choices (manifest, PR sam job, lint and typecheck, Dependabot, SAM 1.174.1, coverage and Prettier) |
| D18 | Pin library `0.2.0`, bump after a release |
| D19 | Infrastructure choices (chain promotion, D4 kept, names, concurrency 10, retention, flag in the CRI template, alias) |
| D20 | Access choices, no alarms for the Lambda |
| D21 | Testing and local development choices |
