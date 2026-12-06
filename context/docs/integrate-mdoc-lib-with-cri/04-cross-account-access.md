# 04 Cross-account access

Status: Reviewed (Task 11, ready for sign-off). Written in Task 7. Inputs: D2, D3, D4, D10, D11, D19; `03-lambda-contract.md`; `06-infrastructure-and-deployment.md`.
Depends on checklist results: yes. Nothing here was checked in AWS. The items to check are in section 9 and feed `09-aws-verification-checklist.md`.

A reader should be able to rebuild every grant and the deploy order from this file without opening a template.

## 1. Who needs what

Two things must be reachable from the Lambda or the CRI, and both live in the **build** account for dev, build and staging, and in the **integration** account for integration:

| Resource | What it is | Used by |
|---|---|---|
| Document signing key (KMS, `ECC_NIST_P256`, `SIGN_VERIFY`) | Signs the MSO. Created by the `wallet-doc-sign-cert` stack | Today: the Java CRI (`COSESigner`, `kms:Sign`, `MessageType=DIGEST`). With the flag on: the `mdoc-issuer` Lambda (D3) |
| Signing certificate in S3, `sign/<keyId>/certificate.pem` | X.509 certificate for that key | The Java CRI only, through `CertificateProvider`. The Lambda gets the certificate bytes in the request and has no S3 access (D3) |

## 2. Account map

| Environment | CRI and Lambda account | Key account and key | Certificate bucket | Cross-account for the Lambda? |
|---|---|---|---|---|
| dev | `219494607463` | build `899032468188`, `arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878` | `wallet-doc-sign-cert-899032468188-certificates` (build) | Yes |
| build | `899032468188` | build, same key | same bucket | No (same account) |
| staging | `804878519326` | build, same key | same bucket | Yes |
| integration | `228170791542` | integration `228170791542`, `arn:aws:kms:eu-west-2:228170791542:key/112cc5ff-e83c-4985-8e52-6ae39433210a` | `wallet-doc-sign-cert-228170791542-certificates` (integration) | No (same account) |

Source: the `EnvironmentVariables` mapping of the CRI template (`CertificatesBucketName`, `DocumentSigningKey1Arn`) and the account IDs in the infra tfvars. The mapping is the authority for what the CRI uses today. The dev account also has its own `wallet-doc-sign-cert` pipeline, so dev may hold an unused key and bucket of its own. The CRI template does not use them. Whether anything else does is unverified (U-K9).

Why dev and staging use the build account's key: a single key and certificate chain is shared by the three non-integration environments. Integration is separate.

## 3. Diagram

```mermaid
flowchart LR
  subgraph acct_cri["CRI account (dev, build or staging; integration for integration)"]
    ecs["ECS task role<br/>wallet-cred-issuer-WalletBEECSTaskRole-*"]
    fn["Lambda mdoc-issuer-&lt;env&gt;<br/>role mdoc-issuer-&lt;env&gt;-lambda-role"]
    ep_l["VPC endpoint: lambda"]
    ep_k["VPC endpoint: kms"]
  end
  subgraph acct_key["Key account (build for dev, build, staging; integration for integration)"]
    key["KMS key (doc signing)<br/>key policy"]
    s3["S3 certificates bucket<br/>bucket policy"]
  end
  ecs -- "1 lambda:InvokeFunction (IAM, same account)" --> ep_l --> fn
  ecs -- "2 s3:GetObject certificate (unchanged)" --> s3
  fn -- "3 kms:Sign DIGEST (IAM + key policy)" --> ep_k --> key
  ecs -. "4 kms:Sign (Java path, flag off, unchanged)" .-> key
```

Calls 1 and 3 are new. Calls 2 and 4 exist today and must keep working, because the Java builder is the rollback (D1, D10).

## 4. Both halves of each permission

A cross-account request is allowed only if the key policy (resource side, in the key's account) and an IAM policy (identity side, in the caller's account) both allow it, and nothing denies it (permissions boundary, service control policies, VPC endpoint policy). In the same account, either half can allow, and the existing root statement in the key policy delegates to IAM.

### 4.1 Grant table (all grants)

| ID | Caller | Action and resource | Half | Where defined | New or existing |
|---|---|---|---|---|---|
| A1 | CRI ECS task role | `lambda:InvokeFunction` on `arn:aws:lambda:eu-west-2:<account>:function:mdoc-issuer-<env>` and `...:*` | Identity (same account, so no Lambda resource policy needed) | `WalletBEECSTaskRole` in the CRI template (`06` 7.2) | New |
| A2 | Lambda role | `kms:Sign` on the key ARN (full ARN, not an alias) | Identity | `mdoc-issuer/template.yaml` role (`06` 6) | New |
| A3 | Lambda role, dev and staging | `kms:Sign` on the build key | Resource (key policy in build) | `document-signing-certificate-issuer/template.yaml`, key `DocumentSigningKey1`, condition `IsBuild` | New (section 5) |
| A4 | Lambda role, build and integration | `kms:Sign` on the same-account key | Resource | Existing statement `EnableAccountRoot` (`kms:*` for the account root) delegates to IAM | Existing, no change |
| A5 | Lambda service | `sts:AssumeRole` for the role | Trust policy | `mdoc-issuer/template.yaml` role | New |
| A6 | Lambda role | Logs write to its log group, VPC network interface actions, X-Ray write | Identity, within the permissions boundary | `mdoc-issuer/template.yaml` role | New |
| A7 | CRI ECS task role | `s3:GetObject` on the certificate bucket, `kms:Sign` and `kms:DescribeKey` on the key | Identity, plus key policy statement `AllowWalletBEECSTaskRoleToSign` and bucket policy statement `AllowWalletBEECSTaskRoleToGetObject` in build | CRI template and DSC template | Existing, must not change |
| A8 | CloudFormation pipeline role | Create the Lambda role with a fixed name, set the permissions boundary, deploy a signed Lambda | Pipeline capability and boundary | Infra pipeline (not readable) | New requirement (U1, U2) |
| A9 | Network | The CRI protected subnets reach the `lambda` interface endpoint, and the Lambda's subnets reach the `kms` interface endpoint, and the endpoint policies allow these calls, including `kms:Sign` on a key in another account | Network and endpoint policy | Infra base stack `spoke-vpc` | Existing endpoints, unverified |

Rule: the Lambda has no S3 grant at all (D3). The certificate bucket policy needs no change.

### 4.2 Why a condition on the account root, not the role ARN

D4 gives the Lambda a fixed role name. The key policy then names the dev and staging **account roots** as principals and limits them with a condition on `aws:PrincipalArn` equal to the two fixed role ARNs. This differs from the existing statement, which lists the ECS task roles as principals, including random suffixes such as `wallet-cred-issuer-WalletBEECSTaskRole-m5E12bUcRtWE`.

Reasons:
- A key policy that lists an IAM role as principal is rejected when that role does not exist yet. With a root principal plus a string condition, the key policy can be deployed before the role exists, so there is no deploy order between the build stack and the dev and staging stacks (U8 verifies this claim, it was not tested).
- The root statement alone would open the key to every IAM identity in that account whose own IAM policy allows `kms:Sign`. The `aws:PrincipalArn` condition limits it to the Lambda role. The IAM half still has to allow it, so a second control remains.
- The role name is stable, whereas the random suffix of a generated role changes if the role is replaced.

Cost: the role name is now a contract between two templates (invariant N2 in `06` section 8).

## 5. Exact statements

### 5.1 Key policy addition (build account, `document-signing-certificate-issuer/template.yaml`)

Add a second item to the `KeyPolicy.Statement` list, next to the existing `AllowWalletBEECSTaskRoleToSign`, inside `!If [IsBuild, ..., !Ref 'AWS::NoValue']` in the same style:

```yaml
          - !If
            - IsBuild
            - Sid: AllowMdocIssuerLambdaToSign
              Effect: Allow
              Principal:
                AWS:
                  - arn:aws:iam::219494607463:root  # dev
                  - arn:aws:iam::804878519326:root  # staging
              Action:
                - 'kms:Sign'
              Resource: '*'
              Condition:
                ArnEquals:
                  'aws:PrincipalArn':
                    - arn:aws:iam::219494607463:role/mdoc-issuer-dev-lambda-role
                    - arn:aws:iam::804878519326:role/mdoc-issuer-staging-lambda-role
            - !Ref 'AWS::NoValue'
```

- Action is `kms:Sign` only (D3). The ECS statement also grants `kms:DescribeKey`, which the Lambda does not need.
- The key policy is deployed through the build `wallet-doc-sign-cert` pipeline. The pipeline also promotes this template to integration, where `IsBuild` is false and the statement is not rendered.
- Optional hardening, low priority: add `StringEquals` on `kms:SigningAlgorithm` = `ECDSA_SHA_256` and `kms:MessageType`. Not adopted by default because the Java statements have none and it adds a failure mode if the signing parameters change.

### 5.2 Lambda role (every account, `mdoc-issuer/template.yaml`)

```yaml
          - Sid: SignWithDocumentSigningKey
            Effect: Allow
            Action: kms:Sign
            Resource: !FindInMap [EnvironmentVariables, !Ref Environment, DocumentSigningKeyArn]
```

- The resource is the full key ARN from the mapping (`06` section 6, same ARNs as the CRI mapping, invariant N4). In a cross-account call the ARN must be the key ARN, not an alias or a bare key ID.
- The role has no other KMS action and no wildcard resource.
- Trust policy: principal `lambda.amazonaws.com`, action `sts:AssumeRole`.
- The role carries the permissions boundary (conditional, as `WalletBEECSTaskRole`), because SAM only applies `Globals.Function.PermissionsBoundary` to roles it creates (`06` I8).

### 5.3 CRI task role addition (every account, CRI `template.yaml`)

```yaml
              - Effect: Allow
                Action: lambda:InvokeFunction
                Resource:
                  - !Sub arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:mdoc-issuer-${Environment}
                  - !Sub arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:mdoc-issuer-${Environment}:*
```

The second resource covers a qualified call (alias or version), although the CRI invokes the unqualified ARN (D19). No Lambda resource-based policy is needed for a same-account IAM caller.

### 5.4 Not changed

The existing key policy statements (`EnableAccountRoot`, `AllowWalletBEECSTaskRoleToSign`), the bucket policy (`AllowWalletBEECSTaskRoleToGetObject`, the `aws:SecureTransport` deny), and the ECS role's S3 and KMS statements stay as they are. They keep the Java path working when the flag is off, which is the rollback (D10).

## 6. How the key ARN and the certificate reach the Lambda

1. CRI template mapping `DocumentSigningKey1Arn` (per environment) becomes the container variable `DOCUMENT_SIGNING_KEY_1_ARN`, read by `ConfigurationService.getDocumentSigningKey1Arn()`.
2. `IssuerSignedFactory` extracts the key ID from the ARN (`ArnUtil.extractKeyId`) and reads `sign/<keyId>/certificate.pem` from `CertificatesBucketName` (mapping, becomes `CERTIFICATES_BUCKET_NAME`) with the ECS task role (A7). The certificate belongs to the key because the doc-sign stack issues it for that key and stores it under the key ID.
3. With the flag on, the CRI sends the full ARN as `context.signingKeyArn` and the DER certificate as `context.signingCertificate` (`03` section 4). The Lambda signs with `KeyId = signingKeyArn` and puts the certificate in `x5chain`.
4. The Lambda's IAM resource comes from its own mapping (A2). The request value and the mapping must name the same key. If the CRI ever sent another key ARN the Lambda role could not use it, because IAM allows only the mapped key, and the call fails with an access error (`SIGNING_ACCESS_DENIED`). That is why no allowlist in the Lambda is needed (OQ-4.2, D14).

Why the Lambda has no S3 access (D3): it receives the certificate in the request, so S3 would add a second cross-account grant (a bucket policy change in build for dev and staging), a second dependency to deploy in order, and extra permissions for no benefit. Keeping the certificate fetch in Java also leaves the existing `CertificateProvider` code unchanged.

Consequence to note: the Lambda cannot check that the certificate belongs to the key (the library does not either). A mismatch produces a credential that fails verification in the wallet and no error at issue time. The post-sign verification in OQ-4.3 (nice to have, low priority) would detect it.

## 7. Deployment order for the grants

The general order is in `06` section 9. For the access grants specifically:

1. Merge and deploy the key policy statement (5.1) in build, before any Lambda exists. It can be deployed ahead of the Lambda role because it uses account roots and a condition (4.2).
2. Deploy the Lambda in an account (pipeline, or `dev-deploy.yml` for dev). The role and its `kms:Sign` statement (5.2) come with it.
3. Deploy the CRI template (5.3) with the flag off. The invoke grant exists, but nothing calls the Lambda.
4. Smoke check in that account with the flag on (`07` section 8). If it fails with `SIGNING_ACCESS_DENIED`, use the symptom table (section 8).
5. Integration needs steps 2 to 4 only, since the key policy there is same-account (A4).

If steps are done in another order nothing breaks while the flag is off: the new statement is inert without the role, and the role is inert without callers. The one hard rule is that the key policy statement must be in place before the flag is turned on in dev or staging.

Rollback: set the flag to `false` and redeploy the CRI (D19). The Java path uses A7, which this work does not change. The key policy statement and the Lambda can stay in place.

## 8. Failure symptoms for each missing grant

What the CRI log shows depends on the error mapping in `03` section 5.2. Detail on a failure is in the Lambda's log (error code and field names only, no values) and in CloudTrail for the `Sign` call (the KMS error and `userIdentity` of the Lambda role).

| Missing or wrong | Where it fails | Symptom (expected error text, from AWS behaviour, not reproduced here) | `03` code | CRI outcome |
|---|---|---|---|---|
| A1 invoke grant | CRI calling Lambda | `AccessDeniedException` from Lambda: the task role is not authorized to perform `lambda:InvokeFunction` | none (SDK exception, not a response) | Not retried (not throttling or timeout), `MdocException` |
| `lambda` endpoint unreachable or endpoint policy blocks | CRI calling Lambda | Connect or API call timeout (`SdkClientException`) | none | Retried once, then `MdocException` |
| Function missing or named differently (N1) | CRI calling Lambda | `ResourceNotFoundException` | none | `MdocException` |
| A2 identity statement missing, wrong key ARN, or the permissions boundary does not allow it | Lambda calling KMS | `AccessDeniedException`: not authorized to perform `kms:Sign` because no identity-based policy allows it (or the boundary does) | `SIGNING_ACCESS_DENIED` | Not retried, `MdocException` |
| A3 key policy statement missing (dev, staging) | Lambda calling KMS | `AccessDeniedException`: no resource-based policy allows `kms:Sign` | `SIGNING_ACCESS_DENIED` | Same |
| A3 role name or account ID differs from the actual role (N2, N3) | Lambda calling KMS | Same text as the line above. The condition does not match, so the statement does not apply | `SIGNING_ACCESS_DENIED` | Same |
| `kms` endpoint policy or an organisation policy blocks cross-account use of the key | Lambda calling KMS | `AccessDeniedException` mentioning a VPC endpoint policy or an explicit deny in a service control policy | `SIGNING_ACCESS_DENIED` | Same |
| `kms` endpoint or security group unreachable from the Lambda | Lambda calling KMS | KMS client timeout inside the Lambda (2 s) | `SIGNING_TIMEOUT` | Retried once, then `MdocException` |
| Alias or key ID used instead of the full ARN in a cross-account call | Lambda calling KMS | `NotFoundException` for the key | `SIGNING_ACCESS_DENIED` | `MdocException` |
| Key disabled or pending deletion | Lambda calling KMS | `DisabledException`, or `KMSInvalidStateException` | `SIGNING_ACCESS_DENIED` for `DisabledException`, `SIGNING_FAILED` otherwise | `MdocException` |
| Key spec or usage does not allow the algorithm | Lambda calling KMS | `InvalidKeyUsageException` | `SIGNING_ACCESS_DENIED` (as listed in `03`) | `MdocException` |
| Lambda role not created because the pipeline cannot create named IAM resources or the boundary blocks the name (U1, U2) | Lambda deployment | The stack update fails with an IAM error before the function exists | n/a | The pipeline fails, nothing changes at runtime (flag off) |
| Lambda code signing config rejects the artifact | Lambda deployment | `CodeSigningConfig` violation on create or update | n/a | The pipeline fails |
| Certificate does not belong to the key | Wallet verification | No runtime error. The credential fails signature verification in a verifier | none | Undetected unless OQ-4.3 is built |
| A7 existing grants broken by a change | Java path (flag off, or rollback) | Java `SigningException` or `ObjectStoreException` | n/a | `CredentialServiceException` |

Caveat on the table: `SIGNING_ACCESS_DENIED` also covers a missing grant for A2 and A3, so the Lambda log must keep the KMS error name and message for those cases, not the request. The error message text from KMS names the principal and the key ARN, not user data, so it is safe to log. The PII rules still apply to anything from the request.

## 9. Unknowns to verify (feed `09-aws-verification-checklist.md`)

| ID | Question | Where |
|---|---|---|
| U-K1 | The live key policy of the build doc-sign key matches the template, and has no console edits | `aws kms get-key-policy` for key `f74c0aae-...` in build (same as `06` U11) |
| U-K2 | The live integration key policy matches the template (only the root statement) | `aws kms get-key-policy` for key `112cc5ff-...` in integration |
| U-K3 | Do the `kms` and `lambda` VPC endpoint policies in dev, build, staging and integration allow `kms:Sign` on a key in another account and `lambda:InvokeFunction` on the new function? | `aws ec2 describe-vpc-endpoints` and the policy documents |
| U-K4 | Do any service control policies or resource control policies restrict cross-account KMS use or role creation by name? | Platform or organisation owners |
| U-K5 | Does the permissions boundary allow `kms:Sign` on a key ARN in another account and `iam:CreateRole` or `iam:PassRole` with the planned name? (same as `06` U2) | `aws iam get-policy-version` |
| U-K6 | A KMS key policy with a root principal and an `aws:PrincipalArn` condition on a role that does not exist yet deploys successfully (the ordering claim in 4.2) | AWS documentation, or a test key in a sandbox account |
| U-K7 | `aws kms describe-key` shows `KeySpec` `ECC_NIST_P256`, `KeyUsage` `SIGN_VERIFY`, state `Enabled`, for the key in build and in integration | `aws kms describe-key` |
| U-K8 | After the first deploy and a smoke call: CloudTrail shows `Sign` by the role `mdoc-issuer-<env>-lambda-role` with no error, and the certificate object exists at `sign/<keyId>/certificate.pem` in the right bucket | CloudTrail, `aws s3api head-object` |
| U-K9 | Does anything use the dev account's own `wallet-doc-sign-cert` key and bucket, given the CRI uses build's? | `aws kms list-aliases` and `aws s3 ls` in dev, and the dev CRI's `DOCUMENT_SIGNING_KEY_1_ARN` value |
| U-K10 | Names of the live roles: `aws iam get-role --role-name mdoc-issuer-<env>-lambda-role` returns the role after the first deploy, in dev, build and staging | After deploy |

## 10. Existing alarms and audits for the current CRI (answer to OQ-7.3)

What exists today, from the CRI repo and the infra repo. Nothing was checked in a live account.

### 10.1 Alarms

| What | Where | Detail |
|---|---|---|
| Low container task count | CRI `template.yaml`, `ExampleCredIssuerLowContainerTaskCountAlarm`, condition `IsBuildOrStagingOrInt` | ECS Container Insights `RunningTaskCount` below 1. **`ActionsEnabled: false` and no alarm actions**, so it changes state but notifies nobody |
| 4xx error rate | `FE4XXErrorAlarm`, same condition | API Gateway 4xx over 50% with at least 5 requests in 30 minutes. **`ActionsEnabled: false`, no actions** |
| Heartbeat canary | `ECRIHeartbeatAlarm`, condition `IsIntegration` only | CloudWatch Synthetics canary `example_cri_heartbeat`, `2xx` below 1 per minute. **`ActionsEnabled: true`**, action and OK action `!ImportValue alarm-sns-topic-warning` |
| Doc builder equivalents | `document-builder/deploy/template.yaml` | The same three patterns (task count, heartbeat `document_builder_heartbeat` in integration) |
| Document signing certificate issuer | `document-signing-certificate-issuer/template.yaml` | **No alarms** |
| Lambda code storage | Infra `cloudwatch-alarm-stack` (base stack, `cloudwatch_alarm_stack_enabled = true`), parameter `LambdaCodeStorageAlarmDescription` | An account-level alarm that the account's Lambda code storage is nearly full. Template is in a private bucket, so the exact threshold and action were not read |

Notification path: infra repo `alarms/` holds two stacks that are deployed **by hand** (`sam build; sam deploy`, no pipeline, no Terraform), once per environment. `alarms/sns` creates a critical and a warning SNS topic and exports them as `alarm-sns-topic-critical` and `alarm-sns-topic-warning`. `alarms/chatbot` connects the topics to Slack through AWS Chatbot. The Slack channels listed are `#di-mobile-wallet-op-<env>-warning-alarms` and `-critical-alarms` for **dev, staging and integration**. **Build has no listed channel**, so whether the exports exist in build is unknown.

Other visibility: Dynatrace dashboards for the example CRI (API Gateway request, 4xx, 5xx and latency; `dashboards/ecri-non-prod-dashboard.json`) and for the document builder, kept as JSON backups. They are non-production dashboards. Build notifications (pipeline results) go to Slack through the `build-notifications` stack (`slack_channel_id` for dev in `dev.tfvars`).

### 10.2 Audits

| What | Where | Detail |
|---|---|---|
| Infrastructure audit hook, Lambda audit hook | Infra `base-stacks` (`infrastructure_audit_hook_enabled`, `lambda_audit_hook_enabled`, both `true`) | Platform stacks from the private template bucket. Their content was not read. The Lambda audit hook is likely to evaluate Lambda deployments, which would include `mdoc-issuer` (U-A1) |
| CloudTrail | Platform level. The VPC has a CloudTrail interface endpoint (`cloudtrail_api_enabled`). No trail, query or alarm for KMS use is defined in either repo | `kms:Sign` calls from the CRI today are recorded by CloudTrail in the account that holds the key, but nothing in these repos watches them |
| Application logs | CRI container logs to a CloudWatch log group with 14 day retention and API Gateway access logs. The CSLS and Splunk subscription filter is commented out ("blocked for now") | No central log forwarding for the CRI |
| KMS or signing alarms | None | No alarm on `kms:Sign` failures, throttling or access denied, for the CRI or the DSC |

### 10.3 What this means for the Lambda

- There is no existing KMS or signing alarm to extend, and none is added: the user decided the Lambda needs no alarms (OQ-7.3, D20). The existing alarm pattern, its disabled actions and the `ImportValue` dependency on the alarms stack are recorded above for information only and are not used.
- Dynatrace is out of scope for the Lambda (requirement 8), so no dashboard or Dynatrace alarm is designed.
- Failures stay visible through the Lambda's own logs (error code, field paths, KMS error name), the CRI's `CredentialServiceException` logs, CloudTrail in the key account, and the smoke checks at rollout (`07` section 8). Nothing notifies anyone automatically.

Unknowns kept for the checklist: U-A1 what the audit hooks check and whether `mdoc-issuer` must satisfy something extra (for example required tags, log retention, tracing); U-A2 is no longer needed (no alarms); U-A3 whether account-level CloudTrail data events for KMS are on and who watches them.

## 11. Decisions and open items from this task

| ID | Item | Decision |
|---|---|---|
| OQ-7.1 | Condition keys `kms:SigningAlgorithm` and `kms:MessageType` on the new key policy statement | No (user agreed with the recommendation). The statement stays as in 5.1 |
| OQ-7.2 | Move the existing ECS statements to the root plus `aws:PrincipalArn` pattern | Out of scope (user) |
| OQ-7.3 | Alarms and audit for `SIGNING_ACCESS_DENIED` | No alarms for the Lambda (user). Section 10 records what exists for the CRI, for information |

Recorded as decision D20 in `01-requirements-and-decisions.md`.

The decisions this file depends on (D3, D4, D10, D11, D14, D19) are already made. U-K3, U-K4, U-K5 and U-K6 can change D4's practical feasibility, in which case the fallback in `06` 7.1 becomes a "needs decision" item.
