# Test a local mdoc builder against the stack

Use this to try an unreleased change to `@govuk-one-login/mobile-wallet-mdoc-builder` in
`mdoc-issuer`, locally or in dev, before the library is published.

The library is packed into a tarball inside `mdoc-issuer/local-lib/` (gitignored) and installed
with `--save`. `package.json` and `package-lock.json` then name the tarball and its version, so it
is always clear what is installed.

Do not commit the `package.json` and `package-lock.json` changes. Step 8 puts them back.

## Why not `npm install --no-save`

`sam build` (esbuild) copies the source to a scratch directory without `node_modules` and installs
the dependencies again from `package-lock.json`. A `--no-save` install is not in the lockfile, so
the deployed bundle silently gets the published version instead. The symptom is
`Error: No changes to deploy` from `sam deploy`. The tarball is copied with the source and is in
the lockfile, so `sam build` installs it.

Paths below assume these checkouts:

- Library: `/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder`
- Issuer: `/Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer`

## Before you start

- The library checkout is on the branch with your change, and the change is saved.
- Give the library a version that is easy to spot, and that is not published, in its
  `package.json`, for example `"version": "0.2.1"`. The commands below use `0.2.1`. Replace it with
  your version.
- Node 22.12 or later (`node -v`).
- For local runs (step 6): Docker running, SAM CLI 1.173.0 or later, AWS CLI v2.
- For a dev deploy (step 7): the setup in `deploy-to-dev.md` (`samconfig.toml`, key policy
  statement, dev credentials).

## 1. Build the library

```bash
cd /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder
npm ci                  # only if node_modules is missing or stale
npm run build           # writes dist/ (ESM, CJS and types)
```

Expect `Build complete` for both ESM and CJS. `dist/` is what gets packed, so always rebuild after
changing the library.

## 2. Pack it into mdoc-issuer/local-lib

```bash
mkdir -p /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer/local-lib
npm pack --ignore-scripts \
  --pack-destination /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer/local-lib
```

The last line printed is the tarball name, for example
`govuk-one-login-mobile-wallet-mdoc-builder-0.2.1.tgz`.

## 3. Install it

```bash
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer
npm install --save-exact --ignore-scripts ./local-lib/govuk-one-login-mobile-wallet-mdoc-builder-0.2.1.tgz
```

## 4. Check what is installed

```bash
grep mdoc-builder package.json
npm ls @govuk-one-login/mobile-wallet-mdoc-builder
npm run verify
```

Expect:

- `package.json` shows
  `"@govuk-one-login/mobile-wallet-mdoc-builder": "file:local-lib/govuk-one-login-mobile-wallet-mdoc-builder-0.2.1.tgz"`.
- `npm ls` shows `@govuk-one-login/mobile-wallet-mdoc-builder@0.2.1`.
- `npm run verify` finishes green (lint, format, typecheck, tests at 100% coverage).

If your change alters library output, a unit test that asserts the old output may fail here. That
is a real signal. Decide whether the test or the change is wrong.

## 5. Build and check the bundle

```bash
npm run local:build     # sam build
```

Expect `Build Succeeded`. Then confirm the bundle has your change. Search for a string that only
your change adds, such as a new error message:

```bash
grep -c "<string only in your change>" .aws-sam/build/MdocIssuerFunction/index.js
```

Expect `1` or more. `0` means the bundle still has the old library. See Troubleshooting.

## 6. Optional: run it locally

This uses local-kms and `sam local`, so no AWS account is involved. It needs the CRI's docker
compose stack running (ports 4559 and 4560).

```bash
# Terminal 1: emulators
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/example-credential-issuer
docker compose up -d

# Terminal 2: start the Lambda (after step 5)
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer
npm run local:start

# Terminal 3: invoke it and verify the credential
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer
npm run local:check
```

Expect `local:check` to print that the credential is valid.

## 7. Deploy to dev and test the stack

With dev credentials (`aws sts get-caller-identity` shows `219494607463`), after step 5:

```bash
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer
sam deploy              # reads samconfig.toml; answer y to the change set
```

Expect the change set to list `MdocIssuerFunction` as `Modify`, and the stack to end in
`UPDATE_COMPLETE`. For the full guide see `deploy-to-dev.md`.

Then issue a SIMPLE_MDOC credential through the dev document builder and check the logs:

```bash
aws logs tail /aws/lambda/mdoc-issuer-dev-poc --region eu-west-2 --since 10m
```

Expect a `Credential build requested` line, a `platform.report` line with status `success`, and no
`Credential build failed`. Open the credential in the wallet to confirm it is accepted.

## Changed the library again?

Bump the library version again (for example `0.2.2`) so the new build is easy to tell apart. Then
repeat steps 1 to 5 and `sam deploy`. If you keep the same version, delete the old tarball first
(`rm local-lib/*.tgz`) and add `--force` to the install in step 3, because the lockfile pins the
tarball's integrity hash.

## 8. Go back to the published version

```bash
cd /Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/mdoc-issuer
git checkout -- package.json package-lock.json
npm ci --ignore-scripts
rm -rf local-lib
npm run local:build
sam deploy              # so dev runs the published version again
git status --short .    # package.json and package-lock.json should not be listed
```

If you do not redeploy, dev keeps running the Lambda built with the local library.

Also revert the version bump in the library's `package.json` before you commit there.

## Troubleshooting

| Symptom                                           | Cause and fix                                                                                              |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `sam deploy`: `No changes to deploy`              | The bundle did not change. Check step 5. The usual cause is a `--no-save` install; use step 3              |
| Step 5 grep prints `0`                            | `dist/` was not rebuilt before packing, or the install used an old tarball. Repeat steps 1 to 3            |
| `npm install` or `npm ci` fails with `EINTEGRITY` | The tarball changed but kept the same name. Bump the version, or reinstall with `--force`                  |
| `npm ls` shows the published version              | Someone ran `git checkout` on the lockfile or `npm ci` from `main`. Repeat step 3                          |
| `npm pack` shows no `dist/` files                 | The build did not run. Run `npm run build` in the library first                                            |
| Lambda log shows `AccessDeniedException`          | The build key policy statement is missing. See `deploy-to-dev.md` step 2                                   |
| Wallet rejects a credential that built fine       | Compare the library output with the published version, for example `deviceKeyInfo` and `keyAuthorizations` |
