# Solution design: integrate the mdoc builder library with the example CRI

Purpose: a Node Lambda wrapping `@govuk-one-login/mobile-wallet-mdoc-builder` builds `SIMPLE_MDOC` credentials for the Java example CRI. This folder is the design only. It contains no implementation.

The plan that produces this folder is `../cri-mdoc-builder-solution-design-plan.md`. Earlier context is `../../integrate-cri-with-mdoc-builder-context-building.md`.

## Reading order for agents

1. `01-requirements-and-decisions.md`: scope, requirements, decision IDs (D1..), glossary, repo map. Read first.
2. `02-architecture.md`: components and flows.
3. `03-lambda-contract.md`: request/response schema, errors, retries.
4. `04-cross-account-access.md`: KMS and IAM grants and deploy order.
5. `05-cicd-and-tooling.md`
6. `06-infrastructure-and-deployment.md`
7. `07-testing-strategy.md`
8. `12-local-library-install.md`: development workflow with the local library.
9. `08-investigations.md`: evidence behind the above.
10. `09-aws-verification-checklist.md` and `10-risks-and-open-questions.md`: what is still unknown.
11. `11-implementation-outline.md`: dependency-ordered phases for the later implementation plan.

Rules for any agent working from this folder:
- Do not commit or change git state. Commit messages are suggestions for the user.
- Do not run AWS commands. Add them to the checklist.
- Decisions are changed only by the user. Mark contradictions "needs decision".

## Status

Reviewed in Task 11 (2026-12-06). The design is complete and consistent apart from the items below, which need the user or AWS access. No file in this folder has been committed by the agent.

| File | Written in | Status | Depends on checklist results |
|------|------------|--------|------------------------------|
| README.md | 1, 11 | Reviewed | No |
| 01-requirements-and-decisions.md | 1, updated through 10 | Reviewed. Decisions D1 to D21 | Yes (validation status section) |
| 02-architecture.md | 8 | Reviewed | Yes (rollout gates) |
| 03-lambda-contract.md | 4 | Reviewed | No |
| 04-cross-account-access.md | 7 | Reviewed | Yes (grants, endpoints, organisation policies) |
| 05-cicd-and-tooling.md | 5 | Reviewed | Yes (Node 26 toolchain, secrets) |
| 06-infrastructure-and-deployment.md | 6 | Reviewed | Yes (pipeline capabilities, boundary, quotas) |
| 07-testing-strategy.md | 8 | Reviewed | Partly (section 8, deployed smoke checks) |
| 08-investigations.md | 2, 3, 5 to 8 | Reviewed | No |
| 09-aws-verification-checklist.md | 9 | Draft. No results yet; the user or a teammate fills it in | n/a (it is the checklist) |
| 10-risks-and-open-questions.md | 10 | Reviewed | Yes |
| 11-implementation-outline.md | 10 | Reviewed | Yes |
| 12-local-library-install.md | 3A | Reviewed | Yes (manual dev deploy, section 5a) |

## What is still open

Nothing below blocks reading the design. Each item is in `10-risks-and-open-questions.md` with an owner.

- Decisions needed from the user: OQ-8.7 (Java client name), OQ-8.8 (fail startup when the flag is on and the ARN is missing), OQ-8.9 (who flips the flags and when), OQ-6.5 (`allowed_services`, after CL-P04 and CL-P05).
- AWS facts to confirm before implementation starts (`09`, "Before" rows): the pipeline capability for a fixed role name (CL-P01, CL-P02, CL-P04), the key policy ordering (CL-K04), cross-account KMS (CL-K10, CL-N02), `nodejs26.x` in `eu-west-2` (CL-L01), endpoints (CL-N01 to CL-N04), concurrency quota (CL-L02), audit hooks (CL-A01).
- Toolchain trials: SAM CLI 1.174.1 with `nodejs26.x` (CL-G04) and a full CI run on Node 26 (CL-G05).

## Handoff

A later implementation plan can be written from `11-implementation-outline.md`. Start with Phase 0 (run the "Before" checklist items and answer the open decisions), then Phase 1 (the Lambda, test first). An agent working from this folder must follow the rules at the top of this file: no git state changes, no AWS commands, decisions changed only by the user.
