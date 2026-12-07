# Local tooling checklist (Task 0)

Done by a human. The agent does not run installs. Results were pasted by the user and recorded here.

| # | Tool | Needed because | Verify with | Expected | Result |
|---|---|---|---|---|---|
| 1 | Node 26 (nvm or fnm) and its bundled npm | Lambda runtime is `nodejs26.x`; `.nvmrc` is `26` | `node -v && npm -v` | v26.x | PENDING. To be validated after `mdoc-issuer/.nvmrc` exists (Task 1). The shell used for the library build was on Node v22.23.2 |
| 2 | SAM CLI 1.174.1 (at least 1.173.0) | Older versions reject `nodejs26.x` in `sam build` | `sam --version` | 1.173.0 or later | OK: SAM CLI 1.174.1 |
| 3 | Docker running, plus the nodejs26 Lambda image | `sam local start-lambda` runs the function in a container | `docker pull public.ecr.aws/lambda/nodejs:26-arm64` | Pull succeeds | OK: image pulled (digest `sha256:71447c90f46bf5d652d8fa569ac27798d6a695d6f9081b0fd0475871b680ebbd`). Open item closed: the image exists |
| 4 | AWS CLI v2 | `aws lambda invoke --endpoint-url http://localhost:3001` | `aws --version` | v2.x | OK: aws-cli 2.36.50 |
| 5 | Local emulators | Provide signing key and certificate | `./gradlew localAwsUp` in `example-credential-issuer` (starts the compose services); ports 4559 and 4560 | Containers healthy | OK: `local_kms_credentialIssuer` and `floci_credentialIssuer` healthy |
| 6 | Container-to-host networking | Lambda container must reach local-kms on the host | `docker run --rm alpine wget -qO- http://host.docker.internal:4559/` | Connects (any HTTP response) | OK: HTTP 405 from local-kms, so the host is reachable. A second run printed nothing, which is also a connection |
| 7 | JDK 17 and Gradle | Tasks 4 to 6 | `java -version` | 17 | OK: Temurin 17.0.20.1. The Gradle wrapper downloaded 9.9.2. `.sdkmanrc` still says `java=17.0.9-amzn` and `gradle=8.8`, so it is out of date relative to the wrapper |
| 8 | pre-commit | Hooks as in the library | `pre-commit --version` | Installed | OK: pre-commit 4.6.2 |
| 9 | Library checkout (backup option only) | `/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder` built with `npm ci && npm run build` | `ls dist/` | Built | OK: `index.cjs`, `index.js`, `index.d.ts`, `index.d.cts` and source maps present. Built on Node v22.23.2, library version 0.2.0 |

## Notes

- Item 1 is the only open item. After Task 1 creates `mdoc-issuer/.nvmrc` containing `26`, run `nvm install` (or `fnm use`) in `mdoc-issuer/` and paste `node -v && npm -v`.
- The library build output shows tsdown targeting `node22.0.0`. That is independent of the Lambda runtime.
- `npm ci` in the library reported 1 low severity advisory. It does not affect this PoC.

## Stage 2 tooling (checked in Task 7, not needed for Stage 1)

- AWS CLI SSO access to dev.
- `nodejs26.x` availability in eu-west-2.
- Whether code signing blocks a manual deploy.
- Checkov (optional).
