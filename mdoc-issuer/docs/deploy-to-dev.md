# Deploy the mdoc issuer Lambda to dev

There is no pipeline yet. The Lambda is deployed by hand to the dev account (`219494607463`) as
the custom stack `mdoc-issuer-dev-poc`. That gives the function `mdoc-issuer-dev-poc` and the role
`mdoc-issuer-dev-poc-lambda-role`.

This guide is for redeploying the existing stack.

## 1. Create samconfig.toml

Create `mdoc-issuer/samconfig.toml` if you do not have it. It is gitignored, so it is not in the
repo:

```toml
version = 0.1

[default.deploy.parameters]
stack_name = "mdoc-issuer-dev-poc"
region = "eu-west-2"
capabilities = "CAPABILITY_NAMED_IAM"
resolve_s3 = true
confirm_changeset = true
parameter_overrides = "Environment=dev NameSuffix=-poc DocumentSigningKeyArn=arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878 PermissionsBoundary=arn:aws:iam::219494607463:policy/wallet-cred-issuer-pipeline-AppProgrammaticPermissionsBoundary-0ae7368e1e01"
```

Keep `NameSuffix=-poc`. The CRI mapping and the key policy only match the `-poc` names.

## 2. Check the key policy (build account)

The Lambda signs with a KMS key in the build account (`899032468188`). The key's policy must
contain the statement `AllowMdocIssuerLambdaToSign`, which allows `kms:Sign` for
`arn:aws:iam::219494607463:role/mdoc-issuer-dev-poc-lambda-role`.

With build credentials (`aws sts get-caller-identity` shows `899032468188`):

```bash
aws kms get-key-policy --key-id arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878 --policy-name default --region eu-west-2 --query Policy --output text | jq '.Statement[].Sid'
```

The output must include `"AllowMdocIssuerLambdaToSign"`. If it does not, every build fails with
`causeName":"AccessDeniedException"` in the Lambda log. The statement was added by hand, so a DSC
deploy that changes the key's `KeyPolicy` can remove it. To add it again, or to remove it, follow
`manual-key-policy-update.md`.

## 3. Build and deploy (dev account)

Switch to dev credentials (`aws sts get-caller-identity` shows `219494607463`). From `mdoc-issuer/`:

```bash
npm ci --ignore-scripts
npm run local:build     # sam build
sam deploy              # reads samconfig.toml and asks before applying the change set
```

Answer `y` to apply the change set. The stack ends in `UPDATE_COMPLETE`, or `CREATE_COMPLETE` on
a first deploy.

## 4. Check it works

Issue a simple document through the dev document builder, then:

```bash
aws logs tail /aws/lambda/mdoc-issuer-dev-poc --region eu-west-2 --since 10m
```

Expect a `Credential build requested` line, a `platform.report` line with status `success`, and no
`Credential build failed`.

## If it fails

| Symptom                                                                             | Cause and fix                                                                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Lambda log: `Credential build failed` with `causeName":"AccessDeniedException"`     | The key policy statement is missing. Repeat step 2                                                |
| CRI log: `no permissions boundary allows the lambda:InvokeFunction action`          | The dev permissions boundary does not allow the CRI to invoke the function. Ask the platform team |
| CRI log: `mdoc issuer Lambda could not be invoked` with `ResourceNotFoundException` | The function is missing or its name differs from the CRI mapping (`mdoc-issuer-dev-poc`)          |
| `sam deploy` fails creating the role                                                | `CAPABILITY_NAMED_IAM` or `PermissionsBoundary` is missing from `samconfig.toml`                  |
| No Lambda invocation at all                                                         | The CRI flag is off, or the document was issued before the CRI deploy finished.                   |

## Remove the stack

Turn the CRI flag off first by running "Deploy to Dev" for `example-credential-issuer` from `main`.
Otherwise issuance fails in dev. Then:

```bash
sam delete --stack-name mdoc-issuer-dev-poc --region eu-west-2
```
