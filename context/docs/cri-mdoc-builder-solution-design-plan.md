# Implementation Plan: Solution design for the mdoc builder Lambda integration

> **NO COMMITS. READ THIS FIRST.**
> The executing agent must NOT run `git commit`, `git add`, `git push`, `git stash`, `git reset` or any other command that changes git state, at any point in this plan. This applies to every task, including this plan file itself.
> Where a task lists a "Suggested commit message", it is text to show the user at the end of the task. It is NOT an instruction to commit. The user commits manually, if and when they choose to.
> If you think a commit is needed, stop and ask the user. Do not commit.

## Problem statement
We want a Node Lambda that wraps `@govuk-one-login/mobile-wallet-mdoc-builder` and builds SIMPLE_MDOC credentials for the Java example CRI (`example-credential-issuer`). Before any implementation, a solution design must exist that a fresh agent with NO prior context can implement from, and that humans can review. This plan produces ONLY that design. It contains no implementation phases and writes no Lambda, Java or infrastructure code.

Related repos (local paths):
- This repo: /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer (Java CRI in `example-credential-issuer`, Node Lambda pattern in `document-signing-certificate-issuer`, earlier context in `context/integrate-cri-with-mdoc-builder-context-building.md`)
- Library: /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder (README.md, docs/validation-rules.md, docs/component-architecture.md); npm: https://www.npmjs.com/package/@govuk-one-login/mobile-wallet-mdoc-builder
- Infra: /Users/schoubey/repositories/gds/mobile-wallet-onboarding-products-infra (terraform/env/<env>/sam-pipelines.tfvars, terraform/stacks/sam-pipelines, terraform/stacks/base-stacks). NOTE: grep_search does not reach this repo; use read_file / list_directory with absolute paths.

## Where files go
- This plan: `context/docs/cri-mdoc-builder-solution-design-plan.md`
- The design (all output of the tasks below): `context/docs/integrate-mdoc-lib-with-cri/`
- Nothing from this plan is written outside `context/docs/`.

## Requirements (from the interview)
1. Design quality bar: implementation-ready spec. Decisions with reasons, exact interfaces (request/response schema, env vars, IAM statements, key-policy changes, tfvars entries, CI/CD and tooling setup), every unknown either resolved by investigation or recorded as an owned open question, and a dependency-ordered outline of later implementation phases.
2. Investigation method: repo-only. The agent reads the three repos. Anything needing a live AWS account becomes a checklist item with the exact command and expected result; the user or a teammate runs it and pastes answers back. The agent does NOT run AWS commands.
3. Existing decisions (below) are fixed inputs, validated against the code. If an investigation contradicts one, mark it "needs decision" in the design; never change it silently.
4. CI/CD and tooling: mirror `document-signing-certificate-issuer` exactly: PR-check and push-to-main workflows, the `quality-gate.manifest.json` entry, sonar-project.properties, dependabot.yml, CODEOWNERS, .pre-commit-config.yaml, cog.toml and conventional-commit scopes. Document every file to add or change.
5. Contract: Java sends the raw SimpleDocument JSON (snake_case, dd-MM-yyyy dates, base64 portrait) plus build context, with a `schemaVersion` field. Context = docType, device public key (base64 SPKI), signing cert (base64 DER), KMS key ARN, status list index and URI, credentialTtlSeconds. The Lambda owns all mdoc mapping (namespaces, FullDate tagging, byte decoding). Design must say where the schema lives and how a version mismatch fails.
6. CRI-to-Lambda identity: a fixed, documented function name per environment; the CRI template constructs the ARN from name/region/account. No cross-stack Export/ImportValue. Design lists "the names agree in both templates" as an invariant to check.
7. Failure handling: no automatic fallback to the Java builder. One bounded retry on throttling or timeouts only, then fail with CredentialServiceException. Validation errors never retry. Design states explicit timeout and retry values.
8. Out of scope: Dynatrace layer (skip, do not design it). MOBILE_DRIVING_LICENCE stays on the Java builder.
9. Local library install: during development the Lambda installs the library from the local checkout (/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder), not from npm, so library changes don't need library PRs, publishes or pipeline runs. The design must cover guardrails that keep this out of main and the cutover to the published package (Task 3A).
10. Delivery: a docs folder with several files (separate fillable AWS checklist), each step ending with a stop for review and a suggested commit message. **No commits are made by the agent.**

## Decisions carried in as inputs
- D: SIMPLE_MDOC only, behind a single boolean flag (e.g. `MDOC_BUILDER_LAMBDA_ENABLED`); Java builder remains the off-state.
- D: CRI calls the Lambda directly with AWS SDK `LambdaClient`; `WalletBEECSTaskRole` gets `lambda:InvokeFunction`; no API Gateway.
- D: Lambda signs with KMS (`kms:Sign` only): SHA-256 the toBeSigned bytes, KMS Sign with MessageType.DIGEST and ECDSA_SHA_256, convert DER to 64-byte r||s. Java reads the cert via `CertificateProvider` and sends it; Lambda has no S3 access.
- D: Fixed Lambda `RoleName` per environment. Build-account doc-sign key policy allows it via an `aws:PrincipalArn` condition with dev and staging account roots. `doc-sign-cert` stack in build needs one redeploy. This differs from the existing pattern that hardcodes ECS task role ARNs with random suffixes.
- D: New SAM project dir in this repo; new pipeline `wallet-mdoc-builder-pipeline`; entries in dev, build, staging and integration sam-pipelines.tfvars; dev doesn't promote; build promotes to staging and integration; staging `allowed_services` needs `Lambda` added.
- D: Runtime `nodejs26.x`, arm64, following `document-signing-certificate-issuer` layout (esbuild, VPC config, code signing, permissions boundary). Dynatrace layer excluded from the design.
- D: Accepted deviations from Java output: Latin-1 only strings (1 to 150 chars), `keyAuthorizations` omitted from deviceKeyInfo (Java will remove it separately), stricter validity validation (validUntil must be in the future).
- D: A byte-comparison test against the Java output is a gate before the dev rollout.
- D: During development the library is installed from the local checkout, with a guard that prevents local references reaching main (Task 3A). Pipeline deployments use the published, pinned npm version.

## Background: confirmed so far
- Java path: CredentialService -> CredentialHandlerFactory -> SimpleMdocHandler -> MdocCredentialBuilder.buildCredential(doc, ECPublicKey, StatusListInformation, ttlSeconds). CredentialService fetches a status list index for MDL and SIMPLE_MDOC before building.
- IssuerSignedFactory reads the cert by key id taken from the key ARN (ArnUtil.extractKeyId); COSESigner signs with KMS DIGEST + ECDSA_SHA_256. ServicesFactory wires builders.
- SimpleDocument: ISO namespace fields family_name, given_name, portrait (bytes), birth_date, issue_date, expiry_date (dd-MM-yyyy), issuing_country, document_number; SIMPLE_MDOC namespace fields type_of_fish, number_of_fishing_rods (int). The age_over_x / address-join logic in the context file applies only to MDL (out of scope).
- Library: `buildMdoc(MdocBuilderInput, SigningFunction)`; deviceKey is SPKI DER; certificateChain DER (only [0] used); dates need `dateFormat: FullDate` (tag 1004); signer returns raw 64-byte r||s; errors are `MdocBuilderError` with `violations`; Node >=22.
- Dev VPC (infra base-stacks terraform.tfvars): `lambda_api_enabled = "Yes"`, `kms_api_enabled = "Yes"`. Other environments NOT verified.
- `wallet-doc-sign-cert-pipeline` (dev sam-pipelines.tfvars) is the pipeline template to copy: allowed_services ["Lambda","EC2","SSM"], additional_code_sign_version_arn DynatraceSigner profile, container_repo_enabled false, include_promotion "No".
- doc-sign-cert template: bucket policy and key policy (IsBuild condition) hardcode ECS task role ARNs for dev (219494607463) and staging (804878519326); integration uses its own key/bucket (228170791542).
- quality-gate.manifest.json registers each service with pre-merge and pre-upload workflow jobs.
- `terraform/stacks/sam-pipelines` has NOT yet been read.

## Hidden dependencies and risks to investigate
1. A fixed Lambda RoleName needs the pipeline to allow named IAM (CAPABILITY_NAMED_IAM) and to be compatible with the permissions boundary. Unverified.
2. aws:PrincipalArn key-policy condition across accounts works only if both halves are granted (key policy in key account + IAM policy on the Lambda role). Document both and the build redeploy ordering.
3. Existing build bucket/key policies hardcode ECS task role ARNs with random suffixes; explain why the Lambda doesn't follow that.
4. `nodejs26.x` support in pinned SAM CLI, cfn-lint, checkov, esbuild target, GitHub setup-node.
5. Network: ECS to Lambda endpoint security-group path, endpoint policy, Lambda and KMS endpoints in build, staging, integration.
6. Lambda 6 MB sync payload limit vs portrait size in document store and refresh_credentials JSON.
7. ECS request timeout vs Lambda timeout and cold starts; reserved concurrency and account quotas.
8. Status list index fetched before the Lambda call, so a failed call wastes an index; record as accepted or find a fix.
9. Clock/TTL semantics: Java CredentialExpiryCalculator and credentialTtlSeconds vs library signed/validFrom/validUntil.
10. Encoding equivalence not yet read: StatusSerializer, COSEUnprotectedHeaderSerializer, DigestIDGenerator, CBOREncoder, integer handling for number_of_fishing_rods.
11. CRI integration tests (run-wallet-integration-tests) and local dev (docker-compose, localAws) behaviour with the flag off; whether a Lambda stub is needed.
12. PII (names, portrait) in Lambda logs; define a redaction rule.
13. How push-to-main uploads the artifact to the build account and how the infra pipeline entry maps to repo, stack name and path; path filters needed because this repo has several services.
14. Integration uses its own key and bucket; confirm whether the Lambda role needs a different key-policy statement there.
15. Whether the npm package is public and how dependabot and .npmrc should handle it.
16. Local library install (see Task 3A): a `file:` or `link:` dependency can't resolve in GitHub Actions or the SAM pipeline, can leak into the lockfile on main, and may behave differently under esbuild bundling than the published package. Needs a guard and a documented cutover to a pinned published version.

## Output structure: context/docs/integrate-mdoc-lib-with-cri/
- README.md: index, reading order for agents, status table
- 01-requirements-and-decisions.md
- 02-architecture.md: components and diagrams
- 03-lambda-contract.md: schema, errors, retries and timeouts, schemaVersion
- 04-cross-account-access.md: how KMS, S3 and IAM access is shared between accounts per environment, with deployment order
- 05-cicd-and-tooling.md
- 06-infrastructure-and-deployment.md: tfvars, templates, names and invariants
- 07-testing-strategy.md
- 08-investigations.md: findings log
- 09-aws-verification-checklist.md: fillable, one row per item with command, expected result, result and date columns
- 10-risks-and-open-questions.md: register with owner and "blocks" field
- 11-implementation-outline.md: derived phases and steps with dependencies
- 12-local-library-install.md: using the local mdoc builder checkout during development, guardrails and cutover to the published package

## Task breakdown
Each task ends with a stop for user review and a suggested commit message. **The agent never commits. The suggested message is only shown to the user.**

### Task 1: Skeleton, conventions and decision register
- Objective: create context/docs/integrate-mdoc-lib-with-cri/, the README index and 01-requirements-and-decisions.md. Include the fixed decisions with reasons, scope and non-scope, a glossary, and a repo/path map for the three repos.
- Guidance: write for a reader with no context. Give every decision an ID (D1, D2, ...) to reference from other files.
- Tests: check all links resolve and every decision has a reason.
- Demo: a reviewable skeleton and decision register.
- Suggested commit message (do NOT commit): `docs: add solution design skeleton and decision register`

### Task 2: Investigate the Java CRI mdoc path
- Objective: read ServicesFactory, ConfigurationService, CertificateProvider, COSESigner, MobileSecurityObjectFactory, ValidityInfoFactory, StatusSerializer, COSEUnprotectedHeaderSerializer, DigestIDGenerator, CBOREncoder, NamespaceTypes, CredentialExpiryCalculator and the refresh-credential path.
- Guidance: record in 08-investigations.md what the Java side produces, byte-level where relevant, and anything the library does differently. Classify differences as accepted, to resolve, or new.
- Demo: an encoding-equivalence table and the list of confirmed and new deviations.
- Suggested commit message (do NOT commit): `docs: record java mdoc build path investigation`

### Task 3: Investigate the mdoc builder library
- Objective: read the library source and docs (validation rules, component architecture): exports, ESM/CJS, engines, dependencies and bundling with esbuild, error types, input limits, how date and integer values encode.
- Guidance: confirm the exact version to pin and how it is consumed (public npm, .npmrc, dependabot).
- Demo: a library interface summary and a mapping table from SimpleDocument fields to MdocBuilderInput.
- Suggested commit message (do NOT commit): `docs: record mdoc builder library investigation`

### Task 3A: Local library installation strategy
- Objective: design how the Lambda consumes `@govuk-one-login/mobile-wallet-mdoc-builder` from the local checkout (/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder) during development, so library changes can be tried without publishing to npm, merging library PRs or triggering build pipelines. Write 12-local-library-install.md.
- Investigate and compare, from the repos (no AWS access needed):
  - (a) `npm install <path-to-lib>` (a `file:` dependency, symlinked). Fast iteration, but the library must be built first (check `main`/`exports`/`types` point at `dist`), and the lockfile gets a machine-specific `file:` entry.
  - (b) `npm pack` in the library, then install the tarball (`file:./...tgz`). A copy, not a symlink, so it exercises the real published layout (ESM/CJS exports, `files` allow-list, bundled types). Slower per change.
  - (c) `npm link`. Mutates global state and is easy to forget.
  - How each behaves with esbuild bundling (symlink resolution, dual ESM/CJS exports, `MainFields: module,main` in the SAM template), `sam build`, jest and tsc.
  - The lib's own build and test scripts, `prepare`/`prepack` hooks, and its Node engines requirement.
- Guardrails to design (hidden dependencies):
  - The local install must never reach main. Define a check (pre-commit hook and a CI step) that fails if `package.json` or `package-lock.json` contains a `file:` or `link:` reference to the library, and say where the check lives.
  - Pipeline-deployed environments cannot see a laptop path. A build triggered by GitHub Actions or the SAM pipeline needs the published npm version. Document that local install covers local development, local tests and manual `sam build`/`sam local` only, and say explicitly whether a manual `sam deploy` from a laptop to dev is allowed. If the user wants local-built code running in dev, that is an open question for the risk register.
  - The cutover: the exact steps to switch from the local reference to a pinned published version (exact version, no range), including regenerating the lockfile and re-running the byte-comparison test.
  - How local-library changes interact with dependabot, the code-signing step and Sonar.
  - Where the byte-comparison test (Task 8) runs against the local build, and how to record which library commit was used.
- Guidance: give the exact commands for the recommended option and the revert commands. State which option the design recommends and why.
- Demo: a reader can wire the Lambda to the local library, rebuild after a library change, and revert to the published package without touching CI.
- Suggested commit message (do NOT commit): `docs: add local library install strategy`

### Task 4: Write the Lambda contract
- Objective: write 03-lambda-contract.md: request and response JSON with schemaVersion, field mapping, typed error responses, timeouts, retry rule, payload size limits (check portrait size from fixtures), PII logging rules.
- Guidance: include example payloads and a JSON schema; say where the schema lives and who owns it; define version-mismatch behaviour.
- Demo: a contract a developer on either side could code against.
- Suggested commit message (do NOT commit): `docs: define mdoc builder lambda contract`

### Task 5: Investigate CI/CD and tooling
- Objective: read the doc-signing-certificate-issuer and CRI workflows, quality-gate.manifest.json, sonar, dependabot, CODEOWNERS, .pre-commit-config.yaml, cog.toml, README and package scripts. Trace how push-to-main uploads artifacts and how the infra pipeline picks them up.
- Guidance: produce a file-by-file table of what to add or change. Include Node 26 compatibility (SAM CLI, cfn-lint, checkov, setup-node, esbuild target) and path filters. Write 05-cicd-and-tooling.md.
- Demo: a complete CI/CD change list with unresolved items flagged.
- Suggested commit message (do NOT commit): `docs: add ci/cd and tooling design`

### Task 6: Investigate the infra repo and deployment mechanics
- Objective: read terraform/stacks/sam-pipelines and the four environments' tfvars. Cover the meaning of allowed_services, permissions boundary, named IAM capabilities, promotion, code-sign settings, account IDs, and VPC endpoint flags per environment (all four).
- Guidance: write 06-infrastructure-and-deployment.md with exact tfvars entries per environment, the naming invariants (Lambda name and role name in both the Lambda template and the CRI template) and the deployment order.
- Demo: per-environment tfvars blocks ready to apply and the list of infra unknowns.
- Suggested commit message (do NOT commit): `docs: add infrastructure and deployment design`

### Task 7: Cross-account access design
- Objective: write 04-cross-account-access.md from the doc-sign-cert and CRI templates and the infra findings. For each environment explain which account holds the key, cert bucket and Lambda, which principal calls what, and both halves of each permission (key policy in the key's account and IAM policy on the Lambda role).
- Guidance: include a diagram and a table of all grants. Document ordering (doc-sign-cert redeploy in build before the dev Lambda can sign), the integration exception, how the key ARN and cert key id reach the CRI config, and why the Lambda doesn't need S3 access. Include failure symptoms for each missing grant.
- Demo: a reader can reconstruct every grant and the deploy order without opening a template.
- Suggested commit message (do NOT commit): `docs: add cross-account access design`

### Task 8: Architecture, testing strategy and failure model
- Objective: write 02-architecture.md and 07-testing-strategy.md: components, sequence diagrams, the feature flag and its default per environment, failure handling (no fallback, one bounded retry, the wasted status-list index), the byte-comparison gate and how it is built (fixed signer, key and clock; excluded fields), integration test and local-dev behaviour, observability and alarms.
- Guidance: record that Java integration tests run with the flag off and say whether anything else is needed.
- Demo: a documented test pyramid and a rollout and rollback procedure.
- Suggested commit message (do NOT commit): `docs: add architecture and testing strategy`

### Task 9: AWS verification checklist
- Objective: write 09-aws-verification-checklist.md. Each item has an ID, environment, purpose, exact CLI or console command, expected result, and empty result and date columns.
- Guidance: cover runtime nodejs26.x in eu-west-2; Lambda and KMS endpoints, their policies and the ECS security-group path (all four environments); current doc-sign key policies and key IDs; bucket policies; existing role names and the permissions boundary ARN; the code-signing config; pipeline capabilities and named IAM; reserved-concurrency quotas; existing stack names.
- Demo: a checklist the user can hand to a teammate; results get folded back into the design.
- Suggested commit message (do NOT commit): `docs: add aws verification checklist`

### Task 10: Risk and open-question register, and the implementation outline
- Objective: write 10-risks-and-open-questions.md and 11-implementation-outline.md. Each unresolved item gets an owner, what it blocks, and how it is closed. The outline gives derived phases and steps in dependency order, with the review stop and a suggested commit message per step (never an instruction to commit), and which steps are blocked by which checklist items.
- Guidance: check cross-references: every hidden dependency listed above is either resolved in a file or has a register entry.
- Demo: a complete design with all open items visible.
- Suggested commit message (do NOT commit): `docs: add risk register and implementation outline`

### Task 11: Consistency review and handoff readiness
- Objective: read the whole folder as a fresh agent would. Fix contradictions between files, check decision IDs and links, confirm every file states its status and its dependency on checklist results. Update the README status table.
- Guidance: apply any checklist results the user has provided by then. Anything still missing stays in the register as blocking.
- Demo: the user reviews the full design and signs it off; a later implementation plan can then be written from 11-implementation-outline.md.
- Suggested commit message (do NOT commit): `docs: finalise mdoc builder lambda solution design`

## Rules for the executing agent
- **NEVER COMMIT.** Do not run `git commit`, `git add`, `git push` or any git command that modifies the repository or index. Read-only git commands (`git status`, `git diff`, `git log`) are allowed. Commit messages in this plan are suggestions shown to the user only.
- This plan only builds the solution design. Do NOT write Lambda, Java or infra code and do not modify other repos.
- Write only inside `context/docs/`.
- Read code to answer questions; do not assume implementation. Where something cannot be verified from the repos, put it in the AWS checklist or the risk register.
- Do not run AWS commands. Do not echo secrets from .env files.
- Stop after every task for user review and show the suggested commit message. Do not start the next task until the user says to continue.
