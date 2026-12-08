# mdoc issuer

A Lambda that builds `SIMPLE_MDOC` credentials for the example credential issuer (CRI) with
[`@govuk-one-login/mobile-wallet-mdoc-builder`](https://www.npmjs.com/package/@govuk-one-login/mobile-wallet-mdoc-builder).
This is a proof of concept. The plan is in `../context/integrate-cri-with-mdoc-builder-poc-plan.md`.

The CRI sends the raw document from the document store plus build context. The Lambda maps it to
mdoc input, signs with KMS and returns the credential:

```
request:  { "document": { ...raw SimpleDocument JSON... },
            "context": { "docType", "deviceKey", "signingCertificate", "signingKeyArn",
                         "statusList": { "idx", "uri" }, "credentialTtlSeconds" } }
response: { "credential": "<base64url>" }  or  { "error": { "message", "violations"? } }
```

The library is pinned to the published `0.2.0`.

## Prerequisites

See `docs/tooling-checklist.md`: Node 26 (`.nvmrc`), SAM CLI 1.173.0 or later, Docker, AWS CLI v2.

```bash
npm ci
npm run verify          # lint, format check, typecheck, tests with 100% coverage
```

## Run the Lambda on its own

Needs the CRI's local emulators, because the Lambda signs with the seeded key in local-kms
(`cd ../example-credential-issuer && ./gradlew localAwsUp`).

```bash
npm run local:build     # sam build
npm run local:start     # sam local start-lambda on http://127.0.0.1:3001 (leave running)
npm run local:check     # invoke with local/sample-request.json and verify the credential
```

`local:check` prints `credential valid and matches the request` when the COSE signature verifies
against the certificate in the credential and every element, the status list and the certificate
match `local/sample-request.json`.

To check any credential: `npm run verify:credential -- <file>`. The file can hold a bare
credential or the Lambda's JSON response. Add the request file as a second argument to also
compare contents.

## End to end: document builder → CRI → Lambda (Stage 1 acceptance)

Uses the document builder front end to create a simple document and issue the credential.

| Service                                          | Port       |
| ------------------------------------------------ | ---------- |
| CRI                                              | 8080       |
| mdoc issuer Lambda (`sam local`)                 | 3001       |
| Document builder (also the CRI's document store) | 8001       |
| CRI emulators: local-kms, Floci                  | 4559, 4560 |
| Document builder emulators: Floci, local-kms     | 4561, 4564 |
| STS mock (`ONE_LOGIN_AUTH_SERVER_URL`)           | 9090       |
| Status list mock (`STATUS_LIST_URL`)             | 3000       |

Start, each in its own terminal:

1. CRI emulators: `cd example-credential-issuer && ./gradlew localAwsUp`
2. Lambda: `cd mdoc-issuer && npm run local:build && npm run local:start`
3. The STS mock and status list mock, as you do today for the local document builder journey.
4. CRI with the flag on:
   ```bash
   cd example-credential-issuer
   MDOC_ISSUER_LAMBDA_ENABLED=true ./gradlew run
   ```
   `ENVIRONMENT` defaults to `local`, so the CRI calls the Lambda at `http://localhost:3001`
   (`LAMBDA_ENDPOINT`) with the function name `MdocIssuerFunction`
   (`MDOC_ISSUER_LAMBDA_FUNCTION_NAME`).
5. Document builder: `cd document-builder && npm run localAws:up && npm run dev`

Then:

1. Open http://localhost:8001/start, choose the simple document and submit it.
2. Open the credential offer and view the credential. The document builder exchanges the offer,
   calls the CRI and shows the decoded credential.
3. Confirm the Lambda built it: the `sam local` terminal shows an `index.handler` invocation and no
   `Credential build failed` line.
4. Optional: copy the raw credential from the page into a file and run
   `npm run verify:credential -- <file>` from `mdoc-issuer/`. It should print `credential valid`.

Flag off check: stop the CRI, start it with plain `./gradlew run`, issue another simple document.
It is built by the Java builder and the `sam local` terminal shows no new invocation.

If it fails:

| Symptom                                                                   | Likely cause                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| CRI returns 500, CRI log has `mdoc issuer Lambda could not be invoked`    | `sam local start-lambda` is not running on 3001                                                  |
| CRI log has `mdoc issuer Lambda returned an error: ...`                   | The Lambda rejected the request. The message names the field. `sam local` log has the error name |
| `sam local` log has `causeName":"UnrecognizedClientException"`            | The Lambda called real KMS: start it with `npm run local:start` (it passes `local/env.json`)     |
| `sam local` log has `causeName":"NotFoundException"` or connection errors | The CRI emulators are not running (`./gradlew localAwsUp`)                                       |
| CRI returns 500 before the Lambda is called                               | Document store, status list mock or STS mock not running                                         |

## Library from the local checkout (backup)

To try unreleased library changes without publishing (see
`../context/docs/integrate-mdoc-lib-with-cri/12-local-library-install.md`):

```bash
export MDOC_LIB_PATH=/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder
(cd "$MDOC_LIB_PATH" && npm ci && npm run build)
npm install --no-save --ignore-scripts "$MDOC_LIB_PATH"   # package.json and lockfile unchanged
git -C "$MDOC_LIB_PATH" rev-parse HEAD                    # record the commit you tested
npm ci                                                    # back to the pinned 0.2.0
```

## Known gaps (PoC)

- `VpcConfig` and reserved concurrency are not in `template.yaml` yet. The function reaches KMS
  over the public endpoint. A VPC switch is a follow-up (see `docs/dev-deployment-checklist.md`).
- There is no pipeline for the Lambda. It is deployed to dev by hand as a custom stack with
  `NameSuffix=-poc`. Steps, checks and rollback are in `docs/dev-deployment-checklist.md`.
- The library `0.2.0` pins `zod` 4.4.3, which has a high severity advisory
  (GHSA-mrhx-c7xc-m3w5). Fixed in later library releases.
- If a signing function returns a Node `Buffer` instead of a plain `Uint8Array`, library `0.2.0`
  encodes the signature wrongly. The KMS signer returns a plain `Uint8Array`, enforced by a test.
