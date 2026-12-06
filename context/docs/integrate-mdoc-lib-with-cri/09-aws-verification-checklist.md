# 09 AWS verification checklist

Status: Draft (Task 9). Nothing in this file has been run. The agent that wrote it runs no AWS commands (requirement 2). A person with access to each account runs the commands, pastes the results into the `Result` column and the date into `Date`, and the results are then folded back into the design (section 7).

Sources of the items: `06-infrastructure-and-deployment.md` section 10 (U1 to U12), `04-cross-account-access.md` section 9 (U-K1 to U-K10) and section 10 (U-A1, U-A3), `12-local-library-install.md` section 5a (D13), `05-cicd-and-tooling.md` section 11 (OQ-5.5a, 5.6, 5.7), `07-testing-strategy.md` section 8 (smoke checks).

## 1. How to use this checklist

- Commands assume the caller has already assumed a role in the target account (profile, SSO or `aws sts assume-role`). Check with `aws sts get-caller-identity` first and confirm the account ID matches the row.
- Region is `eu-west-2` in every command. Placeholders are in `<angle brackets>`.
- Every command is read-only unless the `Purpose` column says "creates". One item creates a short-lived test key in a sandbox account and schedules it for deletion (CL-K04), and one writes a local file (CL-P02). None changes a shared resource.
- Do not paste personal data, credentials or tokens into the `Result` column. Paste the relevant lines of output, or "as expected", or "differs: <what>". Account IDs, ARNs and key IDs are fine.
- Rows marked **Before** can be done now, before anything is deployed. Rows marked **After** need the Lambda, the stack or the pipeline to exist and are done during the rollout (`02` section 8).
- If an `Expected` condition fails, do not change the design silently. Record the difference. `07` and `06` say which decision it touches (section 7).

### 1.1 Environments

| Env | Account | Doc signing key (ARN) | Certificate bucket |
|---|---|---|---|
| dev | `219494607463` | build key (below) | `wallet-doc-sign-cert-899032468188-certificates` |
| build | `899032468188` | `arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878` | `wallet-doc-sign-cert-899032468188-certificates` |
| staging | `804878519326` | build key (above) | `wallet-doc-sign-cert-899032468188-certificates` |
| integration | `228170791542` | `arn:aws:kms:eu-west-2:228170791542:key/112cc5ff-e83c-4985-8e52-6ae39433210a` | `wallet-doc-sign-cert-228170791542-certificates` |

Key ID `f74c0aae-5c7a-42e2-a6c1-287aa60e5878` (build key), key ID `112cc5ff-e83c-4985-8e52-6ae39433210a` (integration key). Fixed names under test: function `mdoc-issuer-<env>`, role `mdoc-issuer-<env>-lambda-role`, SAM stack `wallet-mdoc-issuer`, pipeline stack `wallet-mdoc-issuer-pipeline` (`06` section 4).

## 2. A. Pipeline, IAM and code signing (answers U1 to U4, U9, D4 feasibility)

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-P01 | dev, build | Before | Does the pipeline's CloudFormation deploy action use `CAPABILITY_NAMED_IAM`? (decides D4's fixed role name; `06` U1) | `aws codepipeline list-pipelines --region eu-west-2 --query "pipelines[].name" --output text` to find the doc-sign-cert pipeline name, then `aws codepipeline get-pipeline --name <PIPELINE_NAME> --region eu-west-2 --query "pipeline.stages[].actions[].configuration"` | In the deploy action configuration, `Capabilities` contains `CAPABILITY_NAMED_IAM` (and `CAPABILITY_IAM`). If it contains only `CAPABILITY_IAM`, D4's fixed role name cannot be deployed: fall back per `06` 7.1 (needs decision) | | |
| CL-P02 | dev, build | Before | Read the pipeline template deployed in the account (the copy in the template bucket is private). Gives the capabilities, the permissions boundary definition and the `AllowedService*` mapping (`06` U1, U2) | `aws cloudformation get-template --stack-name wallet-doc-sign-cert-pipeline --template-stage Original --region eu-west-2 --query TemplateBody --output text > pipeline-template.yaml` (writes a local file) | The file contains the deploy action, the `PermissionsBoundary` policy and the mapping from `AllowedService*` names to IAM actions. Search for `Capabilities`, `PermissionsBoundary`, and the names `Lambda`, `EC2`, `KMS` | | |
| CL-P03 | dev, build, staging, integration | Before | Find the permissions boundary ARN used by existing stacks (`06` U2, `04` U-K5) | `aws cloudformation describe-stacks --stack-name wallet-cred-issuer --region eu-west-2 --query "Stacks[0].Parameters[?ParameterKey=='PermissionsBoundary'].ParameterValue" --output text` | An IAM policy ARN in that account (not `none`) | | |
| CL-P04 | dev, build, staging, integration | Before | Read the boundary policy: does it allow what the Lambda role needs? (`06` U2, `04` U-K5) | `aws iam get-policy --policy-arn <BOUNDARY_ARN> --query "Policy.DefaultVersionId" --output text` then `aws iam get-policy-version --policy-arn <BOUNDARY_ARN> --version-id <VERSION_ID> --query "PolicyVersion.Document"` | Allows: `kms:Sign` on a key ARN in another account (dev and staging need the build key); `iam:CreateRole` and `iam:PutRolePolicy` or `iam:AttachRolePolicy` for a role named `mdoc-issuer-*` created with the same boundary attached; `ec2:CreateNetworkInterface` and related VPC actions; CloudWatch Logs and X-Ray write. No explicit deny that matches these. Record exactly which statements allow `lambda:*`, `kms:*` and `iam:*` | | |
| CL-P05 | dev, build, staging, integration | Before | Valid `AllowedService*` names for the new pipeline (`06` OQ-6.5, `["Lambda","EC2"]`) | `aws cloudformation get-template-summary --stack-name wallet-status-list-mock-pipeline --region eu-west-2 --query "Parameters[?starts_with(ParameterKey,'AllowedService')].[ParameterKey,AllowedValues]"` (use any existing pipeline stack in the account) | `Lambda` and `EC2` are listed as allowed values (or the parameter has no restriction). If `KMS` is a separate allowed value and the boundary needs it for `kms:Sign`, add it | | |
| CL-P06 | dev, build | Before | Output names of an existing pipeline stack, to know which values go into GitHub secrets and the downstream tfvars (`06` U3, `05` section 9) | `aws cloudformation describe-stacks --stack-name wallet-doc-sign-cert-pipeline --region eu-west-2 --query "Stacks[0].Outputs" --output table` | Outputs include the GitHub Actions role ARN, the artifact source bucket name, and (build) `ArtifactPromotionBucketArn` and `ArtifactPromotionBucketEventTriggerRoleArn`. Record the exact output key names | | |
| CL-P07 | dev, build, staging, integration | Before | Lambda code signing configuration (`06` U4, D13 item) | `aws lambda list-code-signing-configs --region eu-west-2` then `aws lambda get-code-signing-config --code-signing-config-arn <CSC_ARN> --region eu-west-2` | One config whose allowed publishers contain the build account signing profile version (`arn:aws:signer:eu-west-2:899032468188:/signing-profiles/SigningProfile_FioYZqx2w0W3/UrvgB3mr9E`) in staging and integration, and the account's own signer profile in dev and build. Record `UntrustedArtifactOnDeployment` (`Enforce` or `Warn`). Dynatrace's profile is not needed for the new Lambda | | |
| CL-P08 | dev, build, staging, integration | Before | The new names are free (`06` section 4) | `aws cloudformation describe-stacks --stack-name wallet-mdoc-issuer --region eu-west-2`; `aws cloudformation describe-stacks --stack-name wallet-mdoc-issuer-pipeline --region eu-west-2`; `aws lambda get-function --function-name mdoc-issuer-<env> --region eu-west-2`; `aws iam get-role --role-name mdoc-issuer-<env>-lambda-role` | Each returns "does not exist" (`ValidationError`, `ResourceNotFoundException` or `NoSuchEntity`). Any other result means a name clash | | |
| CL-P09 | dev, build, staging, integration | Before | The VPC stack exports the template needs (`06` section 6) | `aws cloudformation list-exports --region eu-west-2 --query "Exports[?starts_with(Name,'spoke-vpc-')].Name" --output text` | Includes `spoke-vpc-PrivateSubnetIdA`, `spoke-vpc-PrivateSubnetIdB` and `spoke-vpc-AWSServicesEndpointSecurityGroupId` | | |
| CL-P10 | dev, build | Before | The existing platform stacks the new work builds on exist under the expected names (`06` I10) | `aws cloudformation describe-stacks --stack-name wallet-doc-sign-cert --region eu-west-2 --query "Stacks[0].StackStatus"`; `aws cloudformation describe-stacks --stack-name wallet-cred-issuer --region eu-west-2 --query "Stacks[0].StackStatus"` | `CREATE_COMPLETE` or `UPDATE_COMPLETE` for both. (Staging has `wallet-cred-issuer`; integration has both) | | |
| CL-P11 | staging, integration | After (build pipeline exists) | Promotion values for the downstream tfvars (`06` 5.3, 5.4, U9) | `aws cloudformation describe-stacks --stack-name wallet-mdoc-issuer-pipeline --region eu-west-2 --query "Stacks[0].Outputs[?contains(OutputKey,'Promotion')]" --output table`, run in build (for staging) and then in staging (for integration) | Two values: the promotion bucket ARN and the promotion trigger role ARN. Paste into the tfvars blocks | | |

## 3. B. Lambda runtime, quotas and the deployed function (answers U5, U7)

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-L01 | dev | Before | Is `nodejs26.x` accepted by Lambda in `eu-west-2`? There is no read-only API that lists runtimes per region, so use documentation first (`https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html`) and the CLI model, then confirm by the first deploy (CL-L03) | `aws lambda create-function help` and look for `nodejs26.x` in the `--runtime` choices (shows the CLI knows it, not that the region accepts it) | The documentation lists `nodejs26.x` as generally available (the AWS announcement of 2026-11-20 says all commercial regions). Definitive evidence is CL-L03 succeeding | | |
| CL-L02 | dev, build, staging, integration | Before | Concurrency quota for reserved concurrency 10 (`06` OQ-6.4, U7) | `aws lambda get-account-settings --region eu-west-2 --query "{Limit:AccountLimit.ConcurrentExecutions,Unreserved:AccountLimit.UnreservedConcurrentExecutions,Used:AccountUsage.FunctionCount}"` | `Limit` is 1000 or the agreed account quota. `Unreserved` is at least 110, because Lambda keeps at least 100 unreserved after the 10 are reserved. If lower, ask for a quota increase or lower the value | | |
| CL-L03 | dev | After (first deploy) | The function exists with the specified configuration (`06` section 6) | `aws lambda get-function-configuration --function-name mdoc-issuer-dev --region eu-west-2 --query "{Runtime:Runtime,Arch:Architectures,Timeout:Timeout,Memory:MemorySize,Role:Role,Tracing:TracingConfig.Mode,Vpc:VpcConfig.SubnetIds,Csc:CodeSigningConfigArn,Env:Environment.Variables}"` | `nodejs26.x`, `arm64`, 5, 512, role `arn:aws:iam::219494607463:role/mdoc-issuer-dev-lambda-role`, `Active`, two private subnets, a code signing config ARN, environment variables with no secrets and none of `MDOC_ISSUER_LOCAL`, `LOCAL_KMS_ENDPOINT`, `LAMBDA_ENDPOINT` (`06` N11) | | |
| CL-L04 | dev, build, staging, integration | After | Same as CL-L03 for each account, with the matching names | as CL-L03 with `mdoc-issuer-<env>` | As CL-L03 with the account's role ARN | | |
| CL-L05 | dev, build, staging, integration | After | Reserved concurrency (`06` OQ-6.4) | `aws lambda get-function-concurrency --function-name mdoc-issuer-<env> --region eu-west-2` | `ReservedConcurrentExecutions` is 10 | | |
| CL-L06 | dev, build, staging, integration | After | Log group and retention (`06` OQ-6.6) | `aws logs describe-log-groups --log-group-name-prefix /aws/lambda/mdoc-issuer-<env> --region eu-west-2 --query "logGroups[].{Name:logGroupName,Retention:retentionInDays}"` | One group `/aws/lambda/mdoc-issuer-<env>`, retention 3 in dev and 30 elsewhere | | |
| CL-L07 | dev | After | Alias `live` published (`06` OQ-6.8) | `aws lambda get-alias --function-name mdoc-issuer-dev --name live --region eu-west-2 --query "{Name:Name,Version:FunctionVersion}"` | Alias `live` exists | | |
| CL-L08 | dev, build, staging, integration | After | The role's attached boundary and trust (`04` A5, `06` I8, U-K10) | `aws iam get-role --role-name mdoc-issuer-<env>-lambda-role --query "Role.{Boundary:PermissionsBoundary.PermissionsBoundaryArn,Trust:AssumeRolePolicyDocument}"` | Boundary ARN is the account's boundary (CL-P03). Trust is `lambda.amazonaws.com` only | | |
| CL-L09 | dev, build, staging, integration | After | The role's permissions are only the specified ones (`04` 5.2) | `aws iam list-role-policies --role-name mdoc-issuer-<env>-lambda-role` and `aws iam get-role-policy --role-name mdoc-issuer-<env>-lambda-role --policy-name <POLICY_NAME>`, plus `aws iam list-attached-role-policies --role-name mdoc-issuer-<env>-lambda-role` | `kms:Sign` on exactly the environment's key ARN, logs, VPC network interface actions, X-Ray write. No S3, no SSM, no `kms:*`, no wildcard resource for KMS | | |

## 4. C. Network (answers U6, U-K3)

Run each row in all four accounts.

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-N01 | dev, build, staging, integration | Before | `lambda` and `kms` interface endpoints exist and are usable (`06` I5, U6) | `aws ec2 describe-vpc-endpoints --region eu-west-2 --filters "Name=service-name,Values=com.amazonaws.eu-west-2.lambda,com.amazonaws.eu-west-2.kms" --query "VpcEndpoints[].{Service:ServiceName,Id:VpcEndpointId,State:State,Type:VpcEndpointType,PrivateDns:PrivateDnsEnabled,Subnets:SubnetIds,Groups:Groups[].GroupId}"` | Two endpoints, type `Interface`, `available`, `PrivateDns` true, subnets in the private subnets of `spoke-vpc` | | |
| CL-N02 | dev, build, staging, integration | Before | Endpoint policies (`04` U-K3) | `aws ec2 describe-vpc-endpoints --region eu-west-2 --filters "Name=service-name,Values=com.amazonaws.eu-west-2.lambda,com.amazonaws.eu-west-2.kms" --query "VpcEndpoints[].{Service:ServiceName,Policy:PolicyDocument}"` | Either the default full-access policy, or a policy that allows: `lambda:InvokeFunction` on `arn:aws:lambda:eu-west-2:<account>:function:mdoc-issuer-<env>` through the `lambda` endpoint; and `kms:Sign` on the key ARN of the environment (in dev and staging, a key in the build account) through the `kms` endpoint. A policy restricted to own-account resources would block dev and staging | | |
| CL-N03 | dev, build, staging, integration | Before | Endpoint security group ingress (`06` I6) | `aws ec2 describe-security-groups --region eu-west-2 --group-ids <ENDPOINT_SG_ID_FROM_CL-N01> --query "SecurityGroups[].IpPermissions"` | Port 443 allowed from the VPC CIDR, or from the CRI ECS security group and from the Lambda's group (`AWSServicesEndpointSecurityGroupId`). Record which | | |
| CL-N04 | dev, build, staging, integration | Before | The CRI ECS tasks sit in the subnets and security group the template says, so the path to the `lambda` endpoint is the same as to the existing `kms` endpoint (`06` I6) | `aws ecs list-clusters --region eu-west-2`; `aws ecs describe-services --cluster <CLUSTER> --services <SERVICE> --region eu-west-2 --query "services[0].networkConfiguration.awsvpcConfiguration"` | Subnets are the three protected subnets, security group is `WalletBEECSSecurityGroupSpoke` (egress 443 to anywhere). If CL-N03 shows ingress only from specific groups, check the ECS group is allowed | | |
| CL-N05 | dev, build, staging, integration | After (flag on) | End to end reachability, shown by a successful invoke from the CRI (smoke check `07` 8.2) | Not a command: the first successful issuance through the CRI with the flag on | Credential issued, no timeout in the CRI log | | |

## 5. D. Keys, certificates and cross-account grants (answers U-K1 to U-K10, U8, U11)

Run key checks in the account that holds the key (build for dev, build and staging; integration for integration).

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-K01 | build | Before | The live build key policy matches the template (`04` U-K1, `06` U11) | `aws kms get-key-policy --key-id arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878 --policy-name default --region eu-west-2 --output text` | Statements `EnableAccountRoot` (`kms:*` for account root `899032468188`) and `AllowWalletBEECSTaskRoleToSign` (`kms:Sign`, `kms:DescribeKey` for `arn:aws:iam::219494607463:role/wallet-cred-issuer-WalletBEECSTaskRole-m5E12bUcRtWE` and `arn:aws:iam::804878519326:role/wallet-cred-issuer-WalletBEECSTaskRole-HvjrqZ6Gz3YJ`). Nothing else. Any extra statement or difference from the template (console edit) | | |
| CL-K02 | build | After (key policy change deployed) | The new statement is present (`04` 5.1) | same as CL-K01 | Adds statement `AllowMdocIssuerLambdaToSign`: principals the roots of `219494607463` and `804878519326`, action `kms:Sign` only, condition `ArnEquals` on `aws:PrincipalArn` with `arn:aws:iam::219494607463:role/mdoc-issuer-dev-lambda-role` and `arn:aws:iam::804878519326:role/mdoc-issuer-staging-lambda-role`. The two ECS statements are unchanged | | |
| CL-K03 | integration | Before | The live integration key policy matches the template (`04` U-K2) | `aws kms get-key-policy --key-id arn:aws:kms:eu-west-2:228170791542:key/112cc5ff-e83c-4985-8e52-6ae39433210a --policy-name default --region eu-west-2 --output text` | Only `EnableAccountRoot`. (The ECS statement is under `IsBuild` and is not rendered here) | | |
| CL-K04 | sandbox or dev | Before | Creates a test key: a key policy with a root principal and an `aws:PrincipalArn` condition on a role that does not exist deploys successfully (the ordering claim in `04` 4.2, U-K6, U8). Create it, check, then delete it | `aws kms create-key --key-spec ECC_NIST_P256 --key-usage SIGN_VERIFY --region eu-west-2 --policy file://test-key-policy.json` then `aws kms schedule-key-deletion --key-id <KEY_ID> --pending-window-in-days 7 --region eu-west-2`. The policy file is given below this table | `create-key` succeeds, with no `MalformedPolicyException`. If it fails, the root-plus-condition design cannot be deployed ahead of the role and `04` 4.2 must change | | |
| CL-K05 | build, integration | Before | Key properties (`04` U-K7) | `aws kms describe-key --key-id <KEY_ARN> --region eu-west-2 --query "KeyMetadata.{Spec:KeySpec,Usage:KeyUsage,State:KeyState,Algs:SigningAlgorithms,Multi:MultiRegion}"` for the build key and for the integration key | `ECC_NIST_P256`, `SIGN_VERIFY`, `Enabled`, `ECDSA_SHA_256` in the algorithms, `Multi` false | | |
| CL-K06 | build, integration | Before | The certificate object exists for the key (`04` U-K8, 08 section 2.1) | `aws s3api head-object --bucket wallet-doc-sign-cert-899032468188-certificates --key sign/f74c0aae-5c7a-42e2-a6c1-287aa60e5878/certificate.pem --region eu-west-2` in build, and `--bucket wallet-doc-sign-cert-228170791542-certificates --key sign/112cc5ff-e83c-4985-8e52-6ae39433210a/certificate.pem` in integration | HTTP 200 with a `ContentLength` | | |
| CL-K07 | build | Before | The certificate bucket policy matches the template and needs no change (`04` 5.4) | `aws s3api get-bucket-policy --bucket wallet-doc-sign-cert-899032468188-certificates --region eu-west-2 --query Policy --output text` | `AllowWalletBEECSTaskRoleToGetObject` for the dev and staging ECS roles, and the `aws:SecureTransport` deny. No Lambda role | | |
| CL-K08 | dev, staging | Before | The existing ECS task roles named in the key and bucket policies exist (so the existing statements are valid) (`04` U-K10) | `aws iam get-role --role-name wallet-cred-issuer-WalletBEECSTaskRole-m5E12bUcRtWE` in dev, `aws iam get-role --role-name wallet-cred-issuer-WalletBEECSTaskRole-HvjrqZ6Gz3YJ` in staging | Both exist. If the role was replaced (different suffix), the build key policy is stale and the Java path is already broken: stop and raise it | | |
| CL-K09 | dev | Before | The dev CRI points at the build key, and nothing uses a dev-local key (`04` U-K9) | `aws ecs list-task-definitions --family-prefix wallet-cred-issuer --region eu-west-2` then `aws ecs describe-task-definition --task-definition <LATEST_ARN> --region eu-west-2 --query "taskDefinition.containerDefinitions[0].environment[?contains(['DOCUMENT_SIGNING_KEY_1_ARN','CERTIFICATES_BUCKET_NAME'], name)]"` | `DOCUMENT_SIGNING_KEY_1_ARN` is the build key ARN and `CERTIFICATES_BUCKET_NAME` is the build bucket. Also `aws kms list-aliases --region eu-west-2 --query "Aliases[?contains(AliasName,'doc-signing')]"` in dev, to see whether a dev-local key exists | | |
| CL-K10 | dev, staging, build, integration | Before | Organisation policies do not block cross-account KMS use or named IAM roles (`04` U-K4) | `aws organizations list-policies-for-target --target-id <ACCOUNT_ID> --filter SERVICE_CONTROL_POLICY` then `aws organizations describe-policy --policy-id <POLICY_ID>`. Needs organisation-level access: ask the platform team | No policy denies `kms:Sign` on keys in other accounts, `iam:CreateRole` for the role name, or `lambda:CreateFunction` with `nodejs26.x` | | |
| CL-K11 | dev, build, staging, integration | After (Lambda deployed) | The IAM half works (`04` A2) | `aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::<ACCOUNT_ID>:role/mdoc-issuer-<env>-lambda-role --action-names kms:Sign --resource-arns <KEY_ARN> --region eu-west-2 --query "EvaluationResults[].{Action:EvalActionName,Decision:EvalDecision}"` | `allowed` for the identity side. (For dev and staging the key policy side is shown by CL-K12 and the real call) | | |
| CL-K12 | dev, staging | After (key policy and Lambda deployed) | The cross-account call works (`04` A3), proved by the first real `Sign` | See CL-S01 | `Sign` returns a signature, no `AccessDeniedException` | | |
| CL-K13 | dev, build, staging, integration | After | The CRI invoke grant works (`04` A1) | `aws iam simulate-principal-policy --policy-source-arn <ECS_TASK_ROLE_ARN> --action-names lambda:InvokeFunction --resource-arns arn:aws:lambda:eu-west-2:<ACCOUNT_ID>:function:mdoc-issuer-<env> --region eu-west-2 --query "EvaluationResults[].{Action:EvalActionName,Decision:EvalDecision}"` | `allowed` | | |

Test key policy for CL-K04 (`test-key-policy.json`, replace `<SANDBOX_ACCOUNT_ID>`; the role in the condition must not exist):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "EnableAccountRoot",
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::<SANDBOX_ACCOUNT_ID>:root" },
      "Action": "kms:*",
      "Resource": "*"
    },
    {
      "Sid": "AllowNotYetCreatedRoleBySign",
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::<SANDBOX_ACCOUNT_ID>:root" },
      "Action": "kms:Sign",
      "Resource": "*",
      "Condition": {
        "ArnEquals": {
          "aws:PrincipalArn": "arn:aws:iam::<SANDBOX_ACCOUNT_ID>:role/mdoc-issuer-test-lambda-role"
        }
      }
    }
  ]
}
```

## 6. E. Smoke checks, audit and observability

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-S01 | dev, build, staging, integration | After, flag still off | Direct invoke of the Lambda: proves the function, role, key policy, endpoints and certificate without the CRI (`07` 8.1, `04` U-K8) | `aws lambda invoke --function-name mdoc-issuer-<env> --region eu-west-2 --cli-binary-format raw-in-base64-out --payload fileb://request.json response.json` (request file built as `07` 8.1 step 1, fabricated data, no real personal data) | The CLI prints `StatusCode` 200 and no `FunctionError`. `response.json` has `"status":"OK"`. Decoding it with `npm run verify:credential` passes (digests, signature, x5chain, dates) | | |
| CL-S02 | dev | After | Version mismatch response (`03` section 3) | As CL-S01 with `"schemaVersion": 2` | `error.code` `SCHEMA_VERSION_UNSUPPORTED`, `supportedVersions` `[1]`, `retryable` false | | |
| CL-S03 | dev | After | Validation error response (`03` section 5) | As CL-S01 with `birth_date` `31-02-2024` | `error.code` `INVALID_REQUEST`, a violation on `document.birth_date`, no echo of the value | | |
| CL-S04 | build (key account) | After CL-S01 | `Sign` is recorded for the Lambda role (`04` U-K8, `02` section 7) | `aws cloudtrail lookup-events --region eu-west-2 --lookup-attributes AttributeKey=EventName,AttributeValue=Sign --max-results 50 --query "Events[].CloudTrailEvent" --output text`, then search the output for `mdoc-issuer-<env>-lambda-role` | An event with that role as the caller and no `errorCode`. For dev and staging the event is in the build account | | |
| CL-S05 | dev, build, staging, integration | After flag on | The CRI task definition carries the flag and the ARN (`06` 7.2, `03` section 6) | `aws ecs describe-task-definition --task-definition <LATEST_ARN> --region eu-west-2 --query "taskDefinition.containerDefinitions[0].environment[?starts_with(name,'MDOC_ISSUER')]"` | `MDOC_ISSUER_LAMBDA_ENABLED` `true` (after the flip) and `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` equal to `arn:aws:lambda:eu-west-2:<ACCOUNT_ID>:function:mdoc-issuer-<env>` | | |
| CL-S06 | dev, build, staging, integration | After flag on | Issuance through the CRI (`07` 8.2, CL-N05) | Not a command: issue a SIMPLE_MDOC through the wallet app for the environment, then read the CRI and Lambda logs (`aws logs tail /aws/lambda/mdoc-issuer-<env> --since 15m --region eu-west-2`) | Wallet accepts the credential. Lambda log shows `status OK` for the request ID the CRI logged. No personal data in either log (`03` section 9, sentinel rule) | | |
| CL-S07 | dev | After | Rollback rehearsal (`07` 8.2 step 5, `02` section 8) | Set the flag to `false` in the CRI template, deploy, issue a SIMPLE_MDOC | The Java builder issues a valid credential using the existing grants | | |
| CL-A01 | dev, build | Before | What the platform audit hooks check, so `mdoc-issuer` satisfies it (`04` U-A1) | `aws cloudformation get-template --stack-name lambda-audit-hook --template-stage Original --region eu-west-2 --query TemplateBody --output text` and the same for `infrastructure-audit-hook` | A list of rules (for example required tags, log retention, runtime allow-list, tracing, code signing). Record each rule and check the template spec in `06` section 6 against it | | |
| CL-A02 | build | Before | CloudTrail records management events including KMS (`04` U-A3) | `aws cloudtrail describe-trails --region eu-west-2` and `aws cloudtrail get-event-selectors --trail-name <TRAIL_NAME> --region eu-west-2` | A trail with management events enabled (read and write). KMS `Sign` is a management event | | |

## 7. F. Manual deploy to dev (D13, `12` section 5a)

| ID | Env | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-M01 | dev | Before | Would code signing reject an unsigned artifact from a laptop? | Use the `UntrustedArtifactOnDeployment` value recorded in CL-P07 | `Enforce` means an unsigned `sam deploy` is rejected (then a manual deploy needs a signing profile or the `dev-deploy.yml` route). `Warn` allows it with a warning | | |
| CL-M02 | dev | Before | Which role developers use, and can it deploy? | `aws sts get-caller-identity`, then `aws iam simulate-principal-policy --policy-source-arn <DEVELOPER_ROLE_ARN> --action-names cloudformation:CreateStack cloudformation:UpdateStack lambda:CreateFunction lambda:UpdateFunctionCode iam:CreateRole iam:PassRole --region eu-west-2 --query "EvaluationResults[].{Action:EvalActionName,Decision:EvalDecision}"` | `allowed` for the actions the personal-stack route needs. `iam:CreateRole` and `iam:PassRole` also need to pass the boundary (CL-P04) | | |
| CL-M03 | dev | After first pipeline deploy | Can a manual update touch the pipeline-owned stack, and is a service role used? | `aws cloudformation get-stack-policy --stack-name wallet-mdoc-issuer --region eu-west-2` and `aws cloudformation describe-stacks --stack-name wallet-mdoc-issuer --region eu-west-2 --query "Stacks[0].{Termination:EnableTerminationProtection,Role:RoleARN}"` | Record: no stack policy or one that allows updates, termination protection setting, and the service role ARN if any | | |
| CL-M04 | dev | Before | Where `sam deploy` stages artifacts | `aws cloudformation describe-stacks --stack-name aws-sam-cli-managed-default --region eu-west-2 --query "Stacks[0].StackStatus"` and `aws s3 ls` for a SAM managed bucket | The managed stack exists, or the team states which bucket to use with `--s3-bucket` | | |

## 8. G. GitHub, SonarCloud and local tooling (not AWS; answers OQ-5.5a, 5.6, 5.7)

These need GitHub or local access, not AWS.

| ID | Where | When | Purpose | Command | Expected | Result | Date |
|---|---|---|---|---|---|---|---|
| CL-G01 | GitHub | After pipeline outputs known | The secrets exist (`05` section 9) | `gh secret list --repo govuk-one-login/mobile-wallet-example-credential-issuer` | `BUILD_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN`, `BUILD_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME`, `DEV_MDOC_ISSUER_GH_ACTIONS_ROLE_ARN`, `DEV_MDOC_ISSUER_ARTIFACT_SOURCE_BUCKET_NAME` (plus the existing signing profile and Sonar secrets) | | |
| CL-G02 | GitHub | Before | `pr-checks-complete` is a required status check (`05` OQ-5.6) | `gh api repos/govuk-one-login/mobile-wallet-example-credential-issuer/branches/main/protection --jq '.required_status_checks.contexts'` | The list contains the PR checks complete job | | |
| CL-G03 | SonarCloud | Before | Project `mdoc-issuer` exists in organisation `govuk-one-login` (`05` section 4) | Open `https://sonarcloud.io/project/overview?id=mdoc-issuer` (needs access) | The project exists and the CI token can post to it | | |
| CL-G04 | Laptop | Before | SAM CLI 1.174.1 accepts `nodejs26.x` (OQ-5.5a, `05` C1) | Install SAM CLI 1.174.1, then in a folder with a minimal template using `Runtime: nodejs26.x` and the esbuild build method run `sam --version`, `sam validate`, `sam build` | Version `1.174.1`. Both commands succeed. (1.166.2 failed on both.) If `sam validate --lint` is wanted, test it separately: the bundled linter rejected `nodejs26.x` in 1.166.2 | | |
| CL-G05 | GitHub Actions | Before | `actions/setup-node` resolves `26` from `.nvmrc` and the Lambda's toolchain runs on Node 26 (`05` OQ-5.7) | A trial workflow run of the `mdoc-issuer` CI on a branch once the project exists | `npm ci`, lint, typecheck, `test:cov`, Checkov all pass on Node 26 | | |

## 9. What each group blocks and which decision it can change

| Group | Blocks | If an expected result fails |
|---|---|---|
| CL-P01, CL-P02, CL-P04 | First deploy with a fixed role name (D4) | D4 falls back to the `ArnLike` wildcard on the generated role name (`06` 7.1). Needs a decision before the Lambda template is written |
| CL-P05 | `allowed_services` (OQ-6.5) | Change the list in the tfvars blocks. May add `KMS` or another service name |
| CL-P06, CL-P11, CL-G01 | Secrets and downstream tfvars | No design change. The values are filled in |
| CL-P07, CL-M01 | Code signing of the Lambda, and the manual dev deploy (D13) | If signing is enforced and no profile exists for laptops, the manual route is limited to `dev-deploy.yml` |
| CL-P08, CL-P09, CL-P10 | Any deploy | Rename on clash, or investigate a missing export |
| CL-L01, CL-L03 | `nodejs26.x` (D6) | If the region rejects it, fall back to `nodejs24.x` and record a "needs decision" against D6 (the library supports Node 22 and later) |
| CL-L02 | Reserved concurrency (OQ-6.4) | Lower the value or request a quota increase |
| CL-K04 | Deploying the key policy before the role (`04` 4.2) | The key policy must be deployed after the role, or the role principal named directly. Deploy order in `04` 7 changes |
| CL-K01, CL-K03, CL-K05, CL-K06, CL-K07, CL-K08 | The accuracy of `04` | Update `04` to the live state, and raise any difference with the owners of the doc-sign stack |
| CL-K10, CL-N02 | Cross-account signing in dev and staging | If blocked by an organisation policy or the endpoint policy, a change in the owning stack or a decision on a different signing route (needs decision on D4 and D3) |
| CL-N01, CL-N03, CL-N04 | The CRI to Lambda and Lambda to KMS path | Infra change in the VPC stack (`base-stacks`), then re-check |
| CL-A01 | The template spec | Add the missing property to `06` section 6 |
| CL-S01 to CL-S07 | Each environment's flag flip (`02` section 8) | Fix and repeat. Never flip the flag until CL-S01 passes in that account |

## 10. Folding results back

1. Paste each result and date here. Keep this file as the record.
2. For every difference, add a row to `10-risks-and-open-questions.md` with the item ID, the owner and what it blocks, and name the document and decision it touches (section 9).
3. Update the affected design file (`04`, `06`, `07` or `12`) in the same change, mark it with the checklist ID, and change the "Depends on checklist results" line when all its items have results.
4. Task 11 (consistency review) applies any results available then. Items without results stay in the register as blocking.
