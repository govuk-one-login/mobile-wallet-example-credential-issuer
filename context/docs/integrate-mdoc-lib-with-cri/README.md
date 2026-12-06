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

| File | Task | Status | Depends on checklist results |
|------|------|--------|------------------------------|
| README.md | 1 | Draft | No |
| 01-requirements-and-decisions.md | 1 | Draft | Yes (validation status section) |
| 02-architecture.md | 8 | Not started | Yes |
| 03-lambda-contract.md | 4 | Not started | No |
| 04-cross-account-access.md | 7 | Not started | Yes |
| 05-cicd-and-tooling.md | 5 | Not started | Yes (Node 26 tooling) |
| 06-infrastructure-and-deployment.md | 6 | Not started | Yes |
| 07-testing-strategy.md | 8 | Not started | No |
| 08-investigations.md | 2, 3, 5, 6 | Task 2 section done; others not started | No |
| 09-aws-verification-checklist.md | 9 | Not started | n/a (it is the checklist) |
| 10-risks-and-open-questions.md | 10 | Not started | Yes |
| 11-implementation-outline.md | 10 | Not started | Yes |
| 12-local-library-install.md | 3A | Not started | No |
