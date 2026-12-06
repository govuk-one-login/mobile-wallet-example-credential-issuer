# 12 Local library install (development workflow, guardrails, cutover)

Status: Reviewed (Task 11, ready for sign-off). Written in Task 3A. Decision D9 is the input. Findings marked "tested" were run in a throwaway directory outside any repo (deleted afterwards) with Node 22.23.2, npm 10.9.8 and esbuild 0.28.2 (the version in `document-signing-certificate-issuer`). Findings marked "not tested" were read from config only.
Depends on checklist results: yes, for the manual dev deploy rules in section 5a (code signing, deploy permissions and which stack to target; checklist items CL-M01 to CL-M04 in `09`).

The Lambda is named `mdoc-issuer` (user decision D15). Its directory is `mdoc-issuer/` and this document still writes `<lambda-dir>` for it.

## 1. Goal

A developer can wire the Lambda to the local library checkout (`/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder`), rebuild after a library change, and go back to the published package, without publishing to npm, merging library PRs, running a pipeline, or touching CI.

## 2. Facts that drive the design

| # | Fact | Source |
|---|------|--------|
| F1 | The library's `dist/` is git-ignored and is only as fresh as the last `npm run build`. At the time of writing `dist/` was built at 11:39 and the last commit was at 12:17 the same day, so it can be stale. | library `.gitignore`, file times, `git log` |
| F2 | The library's `.npmrc` has `ignore-scripts=true` and `engine-strict=true`. So `npm pack` and `npm install <path>` run no lifecycle script and never build `dist/`. The only `prepare` script is `pre-commit install`. | library `.npmrc`, `package.json` |
| F3 | `package.json` `files` is `["dist"]`. The tarball holds `dist/*` (ESM, CJS, `.d.ts`, `.d.cts`, source maps), `package.json`, `README.md` and `LICENSE`. No source. (tested) | `npm pack` listing |
| F4 | Local HEAD is 31 commits past the published `0.2.0` (`keyAuthorizations` omitted, mixed map values, newer `zod` and `cbor2`). Output sizes differ for the same input: 916 characters from local HEAD and 962 from published 0.2.0 (tested). See `08-investigations.md` 3.1. | tested |
| F5 | CI installs with `npm ci` (`_reusable-node-ci.yml`), and the build and pipeline use the lockfile. A machine path cannot resolve there. | `.github/workflows/_reusable-node-ci.yml` |
| F6 | The sibling Lambda uses esbuild (`Minify: true`, `Target: es2020`, `MainFields: module,main`). | `document-signing-certificate-issuer/template.yaml` |

## 3. Options compared

All options were run against the library with esbuild in both `--format=esm` and `--format=cjs`, with `--target=es2020 --minify --main-fields=module,main --platform=node`.

| | (a) `npm install file:<dir>` | (b) `npm pack` then `npm install file:<tgz>` | (c) `npm link` | (d) `npm install --no-save <dir>` (recommended for daily work) | (e) `npm install --no-save <tgz>` (recommended before a PR and at cutover) |
|---|---|---|---|---|---|
| What it does | Symlink to the checkout | Copy of the packed files | Global symlink, then link into project | Symlink to the checkout, nothing recorded | Copy of the packed files, nothing recorded |
| Edits `package.json` | Yes: `file:<relative path>` (tested) | Yes: `file:<tgz>` | No | No (tested: file and lockfile byte-identical) | No |
| Edits `package-lock.json` | Yes: relative machine path, `resolved` path and a `link` entry (tested) | Yes: `resolved: file:...tgz` and an `integrity` hash tied to one build | No | No (tested) | No |
| Needs a library build first | Yes: `dist/` must be fresh (F1, F2) | Yes, same | Yes | Yes | Yes |
| Library dependencies | Resolved from the library's own `node_modules` through the symlink. The library needs `npm ci` itself | Installed into the Lambda's `node_modules` at the versions the library declares (tested: `zod` 4.6.7, `cbor2` 2.4.2) | As (a) | As (a) | As (b) |
| Exercises the published layout (`files`, `exports`, bundled types) | No (whole repo visible) | Yes | No | No | Yes |
| esbuild bundle runs (esm and cjs) | Works. 498 KB. `instanceof MdocBuilderError` and the error `name` survive minification. `asBase64Url()` has no `=` padding (tested) | Works, same output (tested) | Not tested (needs global state change) | Works (tested) | Works (as (b)) |
| Risk of leaking to main | High: it is in `package.json` | High | Low (nothing committed) but global state lingers and is easy to forget | None: nothing to commit | None |
| How to undo | Edit `package.json` and lockfile back | Same | `npm unlink`, remove global link | `npm ci` or `npm install` restores the pinned published version (tested) | Same as (d) |

Tested after the Vitest decision (D16), in a throwaway project on Node 22.23.2 with Vitest 5.1.2, TypeScript 6.0.3 and the library imported by a test: for options (d) and (e), Vitest ran the tests (including `instanceof MdocBuilderError` and an AWS SDK `SignCommand` mock) and `tsc --noEmit` passed with the symlinked library. `npm install --no-save` left `package.json` and `package-lock.json` unchanged in both cases (including the tarball case, which was not run before), and `npm ci` restored the published `0.2.0`. Not tested for any option: `sam build` and `sam local` (the SAM CLI was not run with a local library, and SAM's esbuild builder runs the project's own esbuild, so it should behave like the direct esbuild runs above). The implementation phase must confirm them. Jest is not used (D16).

### Recommendation

- Day to day: (d), a `--no-save` symlink install. It is fast (a library rebuild is picked up on the next Lambda build with no reinstall), and because package.json and the lockfile never change, there is nothing to leak into main. The committed manifest always keeps the published pin.
- Before opening a PR that depends on library changes, and at cutover: (e), a `--no-save` install of a packed tarball. It proves the real packaged layout works, which is what npm users get.
- Not recommended: (a) and (b) (they write machine-specific entries into committed files) and (c) (global state, easy to forget).
- The guard in section 5 still exists, because a developer can always run a plain `npm install <path>` by mistake.

## 4. Commands

Set once per shell (no paths in committed files):

```bash
export MDOC_LIB_PATH=/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder
```

Proposed npm scripts for `<lambda-dir>/package.json` (use the environment variable, so no path is committed). Names are provisional:

| Script | Command | Purpose |
|---|---|---|
| `lib:local` | `npm --prefix "$MDOC_LIB_PATH" ci && npm --prefix "$MDOC_LIB_PATH" run build && npm install --no-save --ignore-scripts "$MDOC_LIB_PATH" && npm run lib:info` | Install and build library, then link it (option d) |
| `lib:local:packed` | `D=$(mktemp -d) && npm --prefix "$MDOC_LIB_PATH" ci && npm --prefix "$MDOC_LIB_PATH" run build && T=$(npm --prefix "$MDOC_LIB_PATH" pack --pack-destination "$D" --silent) && npm install --no-save --ignore-scripts "$D/$T"` | Option (e). Provisional: `npm pack` and a saved tarball install were tested, but `--no-save` with a tarball and this combined script were not |
| `lib:rebuild` | `npm --prefix "$MDOC_LIB_PATH" run build` | Rebuild after a library change |
| `lib:reset` | `npm ci --ignore-scripts` | Back to the published, pinned version |
| `lib:info` | See section 6 | Print which library is installed |

Without the npm scripts, the manual sequence is:

```bash
# 1. Build the library (dist/ is not rebuilt by npm install or npm pack: ignore-scripts=true)
cd "$MDOC_LIB_PATH" && npm ci && npm run build

# 2. Link it into the Lambda without recording anything
cd <repo>/<lambda-dir> && npm install --no-save --ignore-scripts "$MDOC_LIB_PATH"

# 3. After each library change
cd "$MDOC_LIB_PATH" && npm run build        # no reinstall needed for the symlink

# 4. Build and test the Lambda as normal
cd <repo>/<lambda-dir> && npm test && sam build   # sam build: not tested

# 5. Revert to the published package
cd <repo>/<lambda-dir> && npm ci --ignore-scripts
```

Behaviours to remember:
- Any later `npm install` or `npm ci` in the Lambda directory silently replaces the local library with the published pin (tested). If a test behaves differently after reinstalling, that is why. `lib:info` shows what is installed.
- A `--no-save` install does not survive `npm ci`, so do not run `npm ci` between `lib:local` and `sam build`.
- Use `--ignore-scripts` as the sibling `.npmrc` does (`ignore-scripts=true`, `engine-strict=true`). Because of `engine-strict`, the library's `engines.node >=22` and the Lambda's own `engines` range must both allow the Node version in use. The sibling Lambda's range is `>=22.0.0 <23.0.0`, which excludes Node 26 (D6). The new Lambda's `engines` must allow the runtime, so it cannot be copied unchanged (Task 5).

## 5. Guardrails: keeping the local install out of main

Layers, in order of strength. Layer 1 is the design (nothing to leak). Layers 2 to 4 catch mistakes.

1. Use `--no-save` installs only. The scripts in section 4 never change `package.json` or the lockfile.
2. Pre-commit hook. Add a local hook to the repo-root `.pre-commit-config.yaml`, in the same style as the existing `dsc-*` hooks (`language: system`, a `files` regex, a stage):

   ```yaml
   - repo: local
     hooks:
       - id: mdoc-issuer-no-local-library
         name: mdoc issuer Lambda - no local library references
         language: system
         entry: bash .github/scripts/check-no-local-library-refs.sh
         files: ^<lambda-dir>/(package\.json|package-lock\.json)$
         stages: [pre-commit]
   ```

3. CI step. The same script runs in the PR-check workflow as a job (or a first step) for the new Lambda, and again on push to main before the artifact is built, so it also covers commits made without pre-commit installed. It runs in `pull-request-checks.yml` next to the `<lambda-dir>-code-analysis` job and fails the job, with a message that names the offending line and points at this document.
4. Natural backstop: a `file:` path to a machine directory makes `npm ci` fail in CI because the path does not exist. The failure message is poor, which is why layers 2 and 3 exist. A `file:` reference to a tarball committed inside the repo would resolve in CI, so the script must reject that too.

Script rules, `.github/scripts/check-no-local-library-refs.sh` (does not exist yet; implementation phase). Fail if any of these match in `<lambda-dir>/package.json` or `<lambda-dir>/package-lock.json`:
- A dependency, `devDependency`, `optionalDependency` or `overrides` value starting with `file:`, `link:`, `portal:`, `workspace:` or `git+`, `git:`, `github:`, or a value that ends in `.tgz` or starts with `/`, `./`, `../` or `~`.
- A lockfile `resolved` value starting with `file:`, a lockfile entry with `"link": true`, or any lockfile or manifest string that contains `/Users/` or the library checkout path.
- The library dependency not being an exact version: the `@govuk-one-login/mobile-wallet-mdoc-builder` value must match `^\d+\.\d+\.\d+$` (no `^`, `~`, `>=`, `latest`).
- (Optional) a lockfile `resolved` for the library that is not on `https://registry.npmjs.org/`.

Also: add `.local-library-info` (section 6) to `<lambda-dir>/.gitignore`.

### What can and cannot run against the local library

| Activity | Local library allowed | Notes |
|---|---|---|
| Unit tests and linting on a laptop | Yes | Via option (d) or (e) |
| `sam build` and `sam local invoke` on a laptop | Yes (not tested) | Esbuild bundles whatever is in `node_modules` |
| GitHub Actions PR checks and push-to-main | No | They run `npm ci` from the lockfile and must see the published pin (F5) |
| SAM pipeline deployments (all environments) | No | The pipeline builds from the artifact produced from main. They cannot see a laptop path, and the guard keeps local references out of main |
| Manual `sam deploy` from a laptop to the dev account | Yes, allowed (D13, decided by the user). Dev only, with the rules in section 5a | |

D13 (decided by the user): a manual `sam deploy` of a locally built Lambda to the dev account is allowed. It is a development convenience and is subject to section 5a. It is never allowed for build, staging or integration. (This was OQ-12.1. The earlier recommendation was "no"; the user chose "yes".)

### 5a. Rules for a manual `sam deploy` to dev (D13)

The user allows deploying a locally built Lambda to dev by hand. Because that code can contain unpublished library changes and bypasses the pipeline, these rules apply:

Note on the CI route first: `.github/workflows/dev-deploy.yml` also exists. It is a `workflow_dispatch` workflow (inputs `service` and `gitRef`) that builds any branch or SHA in GitHub Actions and uploads it to the dev pipeline. It uses the lockfile, so it always has the published library pin and cannot carry a local library. Use it when the change does not need a local library (`05-cicd-and-tooling.md` C8, section 6.3).
1. Dev account only. Never build, staging or integration. Those only receive what the pipeline builds from main.
2. Two ways to do it, in order of preference:
   - Personal stack (preferred): `sam deploy --stack-name <your-initials>-mdoc-issuer-dev` with a different function name and role name from the fixed ones in D4 and D11. It cannot disturb the pipeline-owned stack, and the CRI keeps calling the fixed function. To try it from the CRI, point the dev CRI's function ARN configuration at the personal function for the duration of the test, which is a manual change to a dev environment variable and must be put back.
   - The pipeline-owned stack (allowed, with care): deploying over the fixed function replaces the pipeline's version. The next pipeline run overwrites it, which is also the revert. Do this only when the test needs the fixed function name, and tell the team, because other dev users of the CRI will hit your build.
3. Record what was deployed. Before deploying run `lib:info` (section 6) and keep the output with the deploy note. Tag the function with the library commit if a tag mechanism is available (to be settled in the implementation phase).
4. Never commit while local references are in place, and run the guard script (section 5) before every commit, as for all work.
5. Set the CRI flag `MDOC_ISSUER_LAMBDA_ENABLED` for dev only, per the rollout plan (`02` section 8), and switch it back when the test is finished.
6. Before a manual deploy is relied on, check these (CL-M01 to CL-M04 in `09-aws-verification-checklist.md`, none verified):
   - Does the dev account's Lambda code signing config (copied from `document-signing-certificate-issuer`, D6) reject an unsigned artifact from a laptop? If it enforces signing, a manual deploy needs a signing profile or a different route, and this decision's practical value changes.
   - Which IAM role or permission set allows a developer to run `cloudformation` and `lambda` deploy actions in dev, and does the permissions boundary or an SCP block creating the fixed-name role (D4) from outside the pipeline?
   - Does the pipeline stack use a stack policy or termination protection that blocks a manual update?
   - Which S3 bucket does `sam deploy` stage artifacts to, and is it allowed (SAM managed bucket, a team bucket or the pipeline's bucket)?


## 6. Recording which library build was used

`lib:info` writes `<lambda-dir>/.local-library-info` (git-ignored) and prints it:

```bash
{
  echo "library path: $MDOC_LIB_PATH"
  echo "library commit: $(git -C "$MDOC_LIB_PATH" rev-parse HEAD)"
  echo "library dirty: $(git -C "$MDOC_LIB_PATH" status --porcelain | wc -l | tr -d ' ') changed files"
  echo "dist sha256: $(shasum -a 256 "$MDOC_LIB_PATH/dist/index.js" | cut -d' ' -f1)"
  echo "installed version field: $(node -p "require('./node_modules/@govuk-one-login/mobile-wallet-mdoc-builder/package.json').version")"
  echo "installed at: $(date -u +%FT%TZ)"
} | tee .local-library-info
```

Rules:
- Any test result, screenshot or PR note that depends on the local library must quote the commit and the "dirty" count. A dirty tree or a `dist` older than the commit means the result cannot be reproduced.
- The version field (`0.2.0`) is not a reliable identifier (F4), so the commit and `dist` hash are the identifiers.
- The optional structural equivalence test (D8, nice-to-have) runs against the local build exactly like any other test (via (d) or (e)), and its run output includes the contents of `.local-library-info` if it was run this way. A run against the published pin records the pinned version instead.

## 7. Interaction with other tooling

| Tool | Effect of the local install |
|---|---|
| Dependabot | None: with `--no-save` the manifest and lockfile never change, so there is no local reference for it to see. It tracks the published version only. A new library release arrives as a normal Dependabot PR (weekly, Monday, 7-day cooldown in `.github/dependabot.yml`) |
| `minReleaseAge=7d` (sibling `.npmrc`) | Applies to registry installs only. A just-published library release cannot be installed from the registry for 7 days, so use (e) to test a release candidate in the meantime |
| Code signing (pipeline) | Applies to the artifact built by the pipeline from main, which contains the published package. A manual dev deploy bypasses the pipeline build, so whether code signing blocks it is unverified and is a checklist item (section 5a) |
| Sonar | Scans the Lambda's own source. `node_modules` is not scanned, and the local library is not in the repo. Coverage and the scan are unaffected. Confirm `sonar.exclusions` for `node_modules` when writing `sonar-project.properties` (Task 5) |
| Checkov, cfn-lint | Template only, not affected |
| esbuild output | Same bundle layout with local or published library (tested). Size 498 KB local HEAD |

## 8. Cutover: from local development to the pinned published version

The committed manifest always pins a published version, so cutover is changing which published version is pinned, then proving it.

Initial state (before any library work): `package.json` pins the exact version `0.2.0` (OQ-3.1 option c, D18), added once with:

```bash
cd <lambda-dir>
npm install --save-exact --ignore-scripts @govuk-one-login/mobile-wallet-mdoc-builder@0.2.0
```

When a library change is needed in a deployed environment:

1. Land the library change in the library repo (PR, review, release process in the library's `docs/release-process.md`: version bump and tag by the release job, staged npm publish, a maintainer approval with 2FA).
2. Wait until the version is available to the project: with `minReleaseAge=7d` it is installable 7 days after publish. Use option (e) to test earlier.
3. Pin the new version, exactly, and regenerate the lockfile:
   ```bash
   cd <lambda-dir>
   npm install --save-exact --ignore-scripts @govuk-one-login/mobile-wallet-mdoc-builder@<new-version>
   ```
   Then check `git diff` shows only the library line, its entry and its dependency lines in the lockfile, and that the `resolved` URL is `https://registry.npmjs.org/...`. Run `npm run lib:reset` (which is `npm ci`) to prove the lockfile installs cleanly.
4. Run the Lambda's full test suite against the pinned version, plus the structural equivalence test if it has been built (D8). Record the pinned version in the PR description.
5. Run the guard script (section 5) locally. Open the PR. CI repeats it.
6. After the dev deployment, repeat the dev smoke check from the testing strategy (`07` section 8).

If the library change should be tried first in a deployed environment: publish the library (even as a pre-release tag if the library process allows it, to be confirmed with its maintainers, not checked), pin it exactly, and go through the PR path above. There is no shortcut that bypasses main.

## 9. Open items from this task

| ID | Item | Owner | Blocks |
|---|---|---|---|
| OQ-12.1 | Closed: manual dev deploy allowed (D13). Follow-ups in 5a: do the dev account permissions, the code-signing config and the pipeline-owned stack allow a laptop `sam deploy`? (checklist items) | Implementer, AWS access | Rollout rules |
| OQ-12.2 | Vitest and `tsc` against the symlinked library and the tarball were tested (see section 3). `sam build` and `sam local` against a local library are still untested. Confirm in the implementation phase | Implementer | Implementation phase 1 |
| OQ-12.3 | The directory name is closed (`mdoc-issuer`, D15). Still open: the exact quoting of the `lib:local:packed` script | Implementer | None |
| OQ-12.4 | Whether the library's release process supports a pre-release or tagged build for early testing in a deployed environment | Library maintainers | Optional |
| OQ-12.5 | Node 26 behaviour of the library and the Lambda's `engines` range. The library's own CI runs Node 22 and 24 only (05 C14), and the sibling Lambda's `engines` excludes 26. The Lambda uses `>=22.12.0` (05 section 4) | Implementer | Implementation phase 1 |
