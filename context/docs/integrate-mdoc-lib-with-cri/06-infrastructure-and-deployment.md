# 06 Infrastructure and deployment

Status: Reviewed (Task 11, ready for sign-off). Written in Task 6, decisions applied: D19. Inputs: D1 to D19, `03-lambda-contract.md`, `05-cicd-and-tooling.md`.
Depends on checklist results: yes. Every item in section 10 is unverified and goes into `09-aws-verification-checklist.md` (Task 9). Nothing here was checked in AWS.

Repos: infra = `/Users/schoubey/repositories/gds/mobile-wallet-onboarding-products-infra` ("infra"), this repo = "CRI repo". The infra repo is not reachable by `grep_search`, so it was read with shell commands and `read_file`.

## 1. How a service gets deployed (mechanics found in the repos)

1. In the infra repo, `terraform/stacks/sam-pipelines/main.tf` creates one CloudFormation stack per entry in the `pipelines` map of `terraform/env/<env>/sam-pipelines.tfvars`. The stack is created from a template stored in a private S3 bucket (`var.template_bucket`, `.../sam-deploy-pipeline/template.yaml`). That template could not be read (HTTP 403 for an unauthenticated request; not published in a public repo that I could find). Everything about what the pipeline does inside is therefore inferred from its parameters and from the existing services (section 10).
2. Terraform is applied by hand per environment (README: `init-stack.sh <env> sam-pipelines`, then `terraform plan` and `apply -var-file=../../env/<env>/sam-pipelines.tfvars`). The infra repo's own workflows only run SonarQube. A tfvars change in a pull request therefore changes nothing until someone applies it in that account.
3. The pipeline stack is passed `CAPABILITY_IAM` and `CAPABILITY_NAMED_IAM` by Terraform. That is the capability used to create the pipeline stack itself. It says nothing about which capabilities the pipeline uses when it deploys the SAM application stack.
4. Pipeline parameters that shape what the SAM stack may do: `AllowedServiceOne` to `AllowedServiceSeven` (from `allowed_services`, up to 7 names, default `["Lambda","DynamoDB","EC2"]`), `ProgrammaticPermissionsBoundary = "True"`, `AdditionalCodeSigningVersionArns` (from `additional_code_sign_version_arn`), `SigningProfileArn` and `SigningProfileVersionArn` (the AWS Signer profile of the build account, used for code signing), `IncludePromotion`, `AllowedAccounts`, `TruncatedPipelineStackName`, `SAMStackName`. The pipeline passes the SAM stack the parameters `Environment`, `PermissionsBoundary`, `CodeSigningConfigArn` and `VpcStackName` (all of these exist in the DSC and CRI templates).
5. Artifacts reach the pipeline in two ways (`github_repository_name` versus `artifact_source_bucket_arn`):
   - First pipelines in a chain (dev, build) take artifacts from GitHub Actions through `devplatform-upload-action` (see `05-cicd-and-tooling.md` section 1).
   - Downstream pipelines (staging, integration) take them from an upstream pipeline's promotion bucket. They need two values from the upstream pipeline stack outputs: the promotion bucket ARN and the promotion event trigger role ARN (`ArtifactPromotionBucketArn`, `ArtifactPromotionBucketEventTriggerRoleArn`, as named in the comments of `main.tf`). Those are hard-coded in the downstream tfvars with a comment "Get these values from BUILD account's pipeline stack outputs".
6. `include_promotion = "Yes"` makes the pipeline copy a deployed artifact to its promotion bucket for the next account.

## 2. Environments

| Environment | Account | Signing | Pipelines already defined (names) | Promotion today |
|---|---|---|---|---|
| dev | `219494607463` | Own signer stack (`signer_enabled = true`) | doc-builder, cred-issuer, platform-ca, status-list-mock, doc-sign-cert (all `include_promotion = "No"`) | none (dev does not promote) |
| build | `899032468188` | Own signer stack, signing profile `SigningProfile_FioYZqx2w0W3` | doc-builder, cred-issuer, status-list-mock, doc-sign-cert, platform-ca, sts-mock, txma-mock | all `Yes`. `allowed_accounts = ["804878519326","228170791542"]` |
| staging | `804878519326` | Uses the build account's signing profile | doc-builder, cred-issuer only | `Yes` (staging to integration) |
| integration | `228170791542` | Uses the build account's signing profile | doc-builder, cred-issuer (source: staging), platform-ca, doc-sign-cert, status-list-mock, sts-mock, txma-mock (source: build) | `No` |

Region: `eu-west-2`. Organisation IDs `o-pjzf8d99ys` and `o-dpp53lco28`. VPC stack name `spoke-vpc` in all accounts (data source in `data.tf`).

## 3. Findings that shape the design

| # | Finding | Evidence | Effect |
|---|---|---|---|
| I1 | There are two promotion patterns. (a) Chain: build to staging to integration, used by the two services that run on the CRI (doc-builder and cred-issuer: staging's source is the build bucket, integration's source is the staging bucket). (b) Direct: build to integration only, used by doc-sign-cert, status-list-mock, platform-ca and the mocks (no staging pipeline). D5 says "build promotes to staging and integration" but does not say which. The Lambda must exist in every account where the CRI runs, which includes staging | `env/*/sam-pipelines.tfvars` | Decided (OQ-6.1, D19): chain (a), the same as the CRI, so that the Lambda and the CRI reach each account through the same path. D5's wording "build promotes to staging and integration" is read as build to staging to integration |
| I2 | No template in the CRI repo creates an IAM role with a fixed `RoleName`. The DSC and CRI roles are created without names and carry a `PermissionsBoundary`. D4 needs a fixed name. Whether the pipeline's deploy action has `CAPABILITY_NAMED_IAM` is not shown by anything in the repos | grep of all templates in the CRI repo, `main.tf` | Risk, and a checklist item (command: read the CodePipeline deploy action configuration). D4 is kept (OQ-6.2, D19), subject to the checklist answers for U1 and U2. A fallback that avoids the capability is in section 7, to be used only if they fail |
| I3 | `allowed_services` controls the permissions boundary available to the stack. DSC uses `["Lambda","EC2","SSM"]` and its template also grants KMS, S3 and ACM PCA actions, which are not in the list. So KMS and S3 look like they are in the boundary regardless, or the boundary does not restrict on that list alone. The boundary policy itself was not read | `main.tf`, DSC `template.yaml`, tfvars | The new entry proposes `["Lambda","EC2"]` (as status-list-mock: a VPC Lambda). Checklist: read the boundary policy and confirm `kms:Sign` on a key in another account is allowed |
| I4 | `additional_code_sign_version_arn` in the DSC entry is the Dynatrace signing profile. It is needed there because the Lambda includes the Dynatrace layer. D6 excludes the layer, so the new entry omits it | tfvars of dev, build, integration | Omit the attribute. Checklist: confirm a pipeline without it signs and deploys (doc-builder and cred-issuer entries already omit it, but they are containers) |
| I5 | `terraform/stacks/base-stacks/terraform.tfvars` holds `lambda_api_enabled = "Yes"` and `kms_api_enabled = "Yes"` (plus S3, secrets manager, ECR, AppConfig and others) for the stack. No environment file (`env/*/<env>.tfvars`) overrides them, so the same values apply in all four environments | `terraform.tfvars` lines 85 to 103, grep of `env/*/*.tfvars` | Lambda and KMS interface endpoints should exist in dev, build, staging and integration. This is from the repo only. The live VPC, its endpoint policies and security groups are in the checklist (resolves risk 5 in part) |
| I6 | The CRI ECS tasks already call KMS (`kms:Sign`), S3 and DynamoDB from their security group, whose egress is 443 to anywhere. They run in the protected subnets and the DSC Lambda uses the private subnets A and B with the `AWSServicesEndpointSecurityGroupId` import | CRI `template.yaml` lines 124 to 135 and 375 to 380, DSC `template.yaml` | Inference: the ECS tasks can reach interface endpoints, so the Lambda endpoint (same mechanism as KMS) is probably reachable too. Not verified. Checklist |
| I7 | The doc-signing key policy and certificate bucket policy in the DSC template (condition `IsBuild`) list the dev and staging ECS task roles by full ARN including random suffixes, for `kms:Sign`, `kms:DescribeKey` and `s3:GetObject`. The CRI's `DocumentSigningKey1Arn` for dev, build and staging is the build account key `f74c0aae-5c7a-42e2-a6c1-287aa60e5878`. Integration uses its own key `112cc5ff-e83c-4985-8e52-6ae39433210a` and bucket in `228170791542` | DSC and CRI `template.yaml` | The Lambda in dev and staging signs with a key in the build account (cross-account). Build and integration are same-account. Details in `04-cross-account-access.md` (Task 7) |
| I8 | The SAM `Globals.Function.PermissionsBoundary` applies only to roles SAM creates for the function. If the function uses an explicit `Role` (needed for a fixed role name), the role resource must set `PermissionsBoundary` itself, as `WalletBEECSTaskRole` does with the `UsePermissionsBoundary` condition | SAM behaviour. CRI `template.yaml` lines 518 to 520 | The template spec in section 6 sets it on the role. To be confirmed by a deploy in dev |
| I9 | Checkov flagged `CKV_AWS_115` (no function-level concurrent execution limit), `CKV_AWS_116` (no DLQ) and `CKV_AWS_117` (not in a VPC) on a minimal function in a local run. DSC sets `ReservedConcurrentExecutions: 1` and skips `CKV_AWS_116` and `CKV_AWS_173` with comments | local Checkov run (`05` section 3), DSC `template.yaml` | The new template needs a reserved concurrency value, a VPC config, and the same two skips. Concurrency value in OQ-6.4 |
| I10 | The sibling Lambda stack name is `wallet-doc-sign-cert`, its function name is `${AWS::StackName}-issue-doc-signing-certificate` and its pipeline key is `wallet-doc-sign-cert-pipeline` with `truncated_pl_stack_name = "doc-sign-cert"` (used to shorten pipeline resource names such as `PL-doc-sign-cert-PromoTrigRole-...`) | tfvars, DSC template | Pattern for the new names (section 4) |
| I11 | The CRI template's `Environment` parameter allows `dev`, `build`, `staging` and `integration`. The DSC template's allows `dev`, `build` and `integration` only | both templates | The new Lambda template must allow `staging` (also noted in `05` C4) |
| I12 | The CRI gets all per-environment values from a `Mappings` block and `!FindInMap` (key ARN, bucket, URLs). It has a `StackNameIsWalletCredIssuerBE` condition because the same template is also deployed under other stack names | CRI `template.yaml` lines 6 to 105 | The function ARN and the flag follow the same pattern (section 8) |

## 4. Names (fixed, documented)

Working values, fixed by decision D15 (the Lambda is `mdoc-issuer`) and by the DSC pattern (I10). Final approval is OQ-6.3.

| Object | Name | Where it is defined | Where it is referenced |
|---|---|---|---|
| Pipeline (Terraform map key, and CloudFormation stack name) | `wallet-mdoc-issuer-pipeline` | `env/<env>/sam-pipelines.tfvars` | Operators, GitHub secrets naming |
| SAM stack name | `wallet-mdoc-issuer` | `sam_stack_name` in tfvars | Pipeline, `dev-deploy.yml` secrets |
| Truncated pipeline stack name | `mdoc-issuer` | `truncated_pl_stack_name` | Pipeline resource names, for example `PL-mdoc-issuer-PromoTrigRole-...` |
| Lambda function name | `mdoc-issuer-<environment>`: `mdoc-issuer-dev`, `mdoc-issuer-build`, `mdoc-issuer-staging`, `mdoc-issuer-integration` | `FunctionName: !Sub mdoc-issuer-${Environment}` in `mdoc-issuer/template.yaml` | CRI `template.yaml` (ARN and IAM statement), alarms, `03` section 6 |
| Lambda execution role name | `mdoc-issuer-<environment>-lambda-role` | `RoleName: !Sub mdoc-issuer-${Environment}-lambda-role` in `mdoc-issuer/template.yaml` | Build-account doc-sign key policy condition in `document-signing-certificate-issuer/template.yaml` (dev and staging) |
| Function ARN | `arn:aws:lambda:eu-west-2:<account>:function:mdoc-issuer-<environment>` (no alias) | Built in the CRI template with `!Sub arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:mdoc-issuer-${Environment}` | CRI env `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` |
| Log group | `/aws/lambda/mdoc-issuer-<environment>` | Template log group resource (as DSC, which creates `/aws/lambda/<stack>-...` explicitly) | Alarms |
| Role ARN in the key policy | `arn:aws:iam::219494607463:role/mdoc-issuer-dev-lambda-role` and `arn:aws:iam::804878519326:role/mdoc-issuer-staging-lambda-role` | Key policy condition in the DSC template | |

Length checks: the longest role name is `mdoc-issuer-integration-lambda-role` (35 characters) and the longest function name is `mdoc-issuer-integration` (23), both far below the 64-character limits.

Why the function ARN has no alias: DSC uses `AutoPublishAlias: live`, so SAM publishes versions and an alias. Invoking `function:<name>` without a qualifier runs `$LATEST`, which is the latest deployed code. An alias-qualified ARN would need a different IAM resource string. If aliases are used for canary releases in future, change both templates together (OQ-6.8). The IAM statement in section 8 covers `function:<name>` and `function:<name>:*` so either form works.

## 5. Terraform entries (exact blocks)

Add to the `pipelines` map in each environment's `sam-pipelines.tfvars`. Attribute names and styles copy the neighbouring entries (comments in the file style). The attribute `additional_code_sign_version_arn` is omitted on purpose (I4). Values marked `<...>` come from the upstream pipeline's stack outputs after it is created.

### 5.1 dev (`env/dev/sam-pipelines.tfvars`)

```hcl
  # mdoc Issuer Pipeline
  "wallet-mdoc-issuer-pipeline" = {
    enabled                 = true
    sam_stack_name          = "wallet-mdoc-issuer"
    github_repository_name  = "mobile-wallet-example-credential-issuer"
    service_name            = "none"
    truncated_pl_stack_name = "mdoc-issuer"

    # Container repository configuration
    container_repo_enabled = false

    # Pipeline behavior
    allowed_services        = ["Lambda", "EC2"]
    require_manual_approval = "No"
    include_promotion       = "No" # Dev does not promote
    slack_notification_type = "All"
  }
```

### 5.2 build (`env/build/sam-pipelines.tfvars`)

```hcl
  # mdoc Issuer Pipeline
  "wallet-mdoc-issuer-pipeline" = {
    enabled                 = true
    sam_stack_name          = "wallet-mdoc-issuer"
    github_repository_name  = "mobile-wallet-example-credential-issuer"
    service_name            = "none"
    truncated_pl_stack_name = "mdoc-issuer"

    # Container repository configuration
    container_repo_enabled = false

    # Pipeline behavior
    allowed_services        = ["Lambda", "EC2"]
    require_manual_approval = "No"
    include_promotion       = "Yes" # Build promotes to staging (chain: staging then promotes to integration)
    slack_notification_type = "All"
  }
```
No change to build's `allowed_accounts` (`["804878519326","228170791542"]`, already staging and integration).

### 5.3 staging (`env/staging/sam-pipelines.tfvars`)

```hcl
  # mdoc Issuer Pipeline
  "wallet-mdoc-issuer-pipeline" = {
    enabled                 = true
    sam_stack_name          = "wallet-mdoc-issuer"
    service_name            = "none"
    truncated_pl_stack_name = "mdoc-issuer"

    # Get these values from BUILD account's pipeline stack outputs
    artifact_source_bucket_arn                    = "<build ArtifactPromotionBucketArn>"
    artifact_source_bucket_event_trigger_role_arn = "<build ArtifactPromotionBucketEventTriggerRoleArn>"

    # Container repository configuration
    container_repo_enabled = false

    # Pipeline behavior
    allowed_services        = ["Lambda", "EC2"]   # D5: Lambda is not in staging's current lists
    require_manual_approval = "No"
    include_promotion       = "Yes"               # chain: staging promotes to integration
    slack_notification_type = "All"
  }
```

### 5.4 integration (`env/integration/sam-pipelines.tfvars`)

Chain (decided, OQ-6.1):

```hcl
  # mdoc Issuer Pipeline
  "wallet-mdoc-issuer-pipeline" = {
    enabled                 = true
    sam_stack_name          = "wallet-mdoc-issuer"
    service_name            = "none"
    truncated_pl_stack_name = "mdoc-issuer"

    # Get these values from STAGING account's pipeline stack outputs
    artifact_source_bucket_arn                    = "<staging ArtifactPromotionBucketArn>"
    artifact_source_bucket_event_trigger_role_arn = "<staging ArtifactPromotionBucketEventTriggerRoleArn>"

    container_repo_enabled = false

    allowed_services        = ["Lambda", "EC2"]
    require_manual_approval = "No"
    include_promotion       = "No" # no promotion past int
    slack_notification_type = "All"
  }
```

The direct pattern (integration reading the build pipeline's outputs, staging not promoting) was rejected in OQ-6.1.

### 5.5 Other infra changes

- None to `base-stacks` (Lambda and KMS endpoints are already enabled for all environments by the shared `terraform.tfvars`, I5). Checklist items confirm they exist and allow the traffic.
- No new IAM or KMS resources in the infra repo. The grants live in the CRI repo templates (sections 7 and 8).

## 6. Spec for `mdoc-issuer/template.yaml` (design level, not code)

Same layout as the DSC template (`AWSTemplateFormatVersion`, `Transform: AWS::Serverless-2016-10-31`, parameters, conditions, mappings, globals, resources). Differences from DSC are listed.

| Area | Specification |
|---|---|
| Parameters | `CodeSigningConfigArn` (default `none`), `Environment` (`dev`, `build`, `staging`, `integration`, default `dev`), `PermissionsBoundary` (default `none`), `VpcStackName` (default `spoke-vpc`). Conditions `UsePermissionsBoundary`, `UseCodeSigning` as DSC |
| Mappings (per environment) | `DocumentSigningKeyArn` (dev, build, staging: `arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878`, integration: `arn:aws:kms:eu-west-2:228170791542:key/112cc5ff-e83c-4985-8e52-6ae39433210a`, the same ARNs as the CRI mapping, invariant N4 in section 8), `CloudwatchLogRetentionDays` (dev 3, build, staging and integration 30; decided in OQ-6.6), `LambdaLogLevel` (dev `DEBUG`, others `INFO`), `ReservedConcurrency` (10 in every environment, decided in OQ-6.4, subject to the account quota check U7) |
| Globals | `Runtime: nodejs26.x`, `Architectures: [arm64]`, `LoggingConfig` JSON with application and system log levels from the mapping, `CodeSigningConfigArn` when enabled, `PermissionsBoundary` when set, `AutoPublishAlias: live` as DSC (decided, OQ-6.8). No `Layers` and no `DT_*` environment variables (Dynatrace excluded) |
| Function | `FunctionName: !Sub mdoc-issuer-${Environment}`, `Handler` of the compiled entry point, `Role: !GetAtt MdocIssuerFunctionRole.Arn`, `Timeout: 5`, `MemorySize: 512` (03 section 7.1), `ReservedConcurrentExecutions` from the mapping, `Tracing: Active` (as DSC), `DependsOn` the log group, environment variables `POWERTOOLS_SERVICE_NAME`, `SUPPORTED_SCHEMA_VERSIONS`, `LOG_LEVEL` and nothing secret. `VpcConfig` exactly as DSC: security group from the import `${VpcStackName}-AWSServicesEndpointSecurityGroupId`, subnets from the imports `${VpcStackName}-PrivateSubnetIdA` and `...B` |
| Metadata | `BuildMethod: esbuild`, `Minify: true`, `Target: es2020`, `MainFields: module,main`, `EntryPoints` the handler (as DSC; tested for the library bundle in `12`). Checkov skips for `CKV_AWS_116` (synchronous invocation) and `CKV_AWS_173` (no secrets in env vars), `CKV_AWS_158` for the log group, each with a comment, as DSC |
| Role (explicit) | `AWS::IAM::Role`, `RoleName: !Sub mdoc-issuer-${Environment}-lambda-role`, trust `lambda.amazonaws.com`, `PermissionsBoundary` conditional (I8). Managed policies or inline: CloudWatch Logs write on the log group, the VPC network interface actions (`ec2:CreateNetworkInterface`, `DescribeNetworkInterfaces`, `DeleteNetworkInterface`, as `AWSLambdaVPCAccessExecutionRole`), X-Ray write (as DSC statement `AWSXRayDaemonWriteAccess`). One statement for `kms:Sign` on the mapping's key ARN, resource that exact ARN. No `kms:GetPublicKey`, no `kms:DescribeKey`, no S3, no SSM, no ACM PCA |
| Log group | `/aws/lambda/mdoc-issuer-${Environment}` with `RetentionInDays` from the mapping |
| Outputs | None needed. The CRI uses a constructed ARN, not an export (D11) |

Template checks that must pass on CI: `sam validate` and `sam build` with SAM CLI `1.174.1` (`05` C1), Checkov, the `Environment` allowed values, and that no `Fn::ImportValue` refers to anything other than the VPC stack (the same imports DSC uses).

## 7. Changes to other templates

### 7.1 `document-signing-certificate-issuer/template.yaml` (build account, condition `IsBuild`)

Add one statement to the `DocumentSigningKey1` key policy: principals are the account roots of dev and staging, with an `aws:PrincipalArn` condition listing the two role ARNs (section 4). Action `kms:Sign` only. This is the existing decision D4. Principal and condition are used instead of the role ARN as principal because KMS rejects a key policy whose named IAM principal does not exist yet, while a condition on an ARN string does not need the role to exist (AWS behaviour; not verified here, goes in the checklist). It removes any deploy order dependency between the two stacks. The IAM half (`kms:Sign` on the role) is in section 6. The bucket policy needs no change because the Lambda does not read S3 (D3). `04-cross-account-access.md` (Task 7) writes the full statement and the failure symptoms.

The DSC pipeline promotes build to integration, so this template change also deploys there. The statement sits under `IsBuild`, so it has no effect in integration.

Fallback if named roles are not possible (OQ-6.2): let SAM create the role (random suffix) and use `ArnLike` on `aws:PrincipalArn` with `arn:aws:iam::<account>:role/wallet-mdoc-issuer-MdocIssuerFunctionRole-*` (the CloudFormation naming pattern `<stack>-<logical id>-<suffix>`). This needs no `CAPABILITY_NAMED_IAM`, but the role name then depends on the logical id and stack name, which must be frozen. This is a design change to D4 and is not applied.

### 7.2 `example-credential-issuer/deploy/template.yaml` (all four environments)

| Change | Specification |
|---|---|
| Flag | A `MdocIssuerLambdaEnabled` entry per environment in the existing `EnvironmentVariables` mapping (or a parameter), values `"false"` initially for all, then `"true"` per environment as rollout proceeds. Container env var `MDOC_ISSUER_LAMBDA_ENABLED` |
| Function ARN | Container env var `MDOC_ISSUER_LAMBDA_FUNCTION_ARN` = `!Sub arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:mdoc-issuer-${Environment}` |
| IAM | In `WalletBEECSTaskRole` `TaskPermissions`: statement `lambda:InvokeFunction` with resources `arn:aws:lambda:<region>:<account>:function:mdoc-issuer-<environment>` and `...:*` |
| Network | None expected (egress 443 to anywhere is already allowed). Needs the `lambda` interface endpoint reachable from the protected subnets (checklist) |

Rollback note (decided, OQ-6.7, D19): the flag lives in the CRI CloudFormation template (mapping and container environment variable). Flipping it needs a CRI deployment through the pipeline, which takes minutes and promotes through the chain. The user accepts this. A runtime flag (AppConfig) is not pursued.

## 8. Naming and agreement invariants

These must hold, and each is cheap to check mechanically.

| ID | Invariant | How to check (repo-only unless marked) |
|---|---|---|
| N1 | The function name `mdoc-issuer-<environment>` is identical in `mdoc-issuer/template.yaml` (`FunctionName`), the CRI template (ARN and IAM resource), alarms, and `03` section 6. R6 | A CI check or review checklist: `grep -rn "mdoc-issuer-" --include=template.yaml` shows one pattern. Optionally a script that extracts the two names from both templates and compares them |
| N2 | The role name `mdoc-issuer-<environment>-lambda-role` in `mdoc-issuer/template.yaml` equals the role names in the build `DocumentSigningKey1` policy condition, for dev and staging | Same grep. AWS: `aws iam get-role` in dev and staging (checklist) |
| N3 | The account IDs in the key policy condition are the dev (`219494607463`) and staging (`804878519326`) accounts, equal to `account_id` in `env/dev/sam-pipelines.tfvars` and `env/staging/sam-pipelines.tfvars` | Read both files |
| N4 | The key ARN in the Lambda template mapping equals the CRI's `DocumentSigningKey1Arn` for each environment, and equals the `context.signingKeyArn` the CRI sends | Compare the two mappings |
| N5 | `Environment` allowed values are the same four values in both templates | Read both templates |
| N6 | `SUPPORTED_SCHEMA_VERSIONS` of the deployed Lambda contains the `schemaVersion` the CRI sends (`03` section 3) | Unit contract test, and deploy order rule |
| N7 | Lambda timeout (5 s) is below the CRI per-attempt timeout (7 s) (`03` section 7.1) | Review of both configs |
| N8 | `allowed_services` includes `Lambda` and `EC2` wherever the pipeline deploys the template. Staging had no `Lambda` entry before this work (D5) | Read `sam-pipelines.tfvars` |
| N9 | Region is `eu-west-2` everywhere | Read |
| N10 | The tfvars names `sam_stack_name = "wallet-mdoc-issuer"` and `truncated_pl_stack_name = "mdoc-issuer"` are the same in all four environment files | Read |
| N11 | No deployed template sets `MDOC_ISSUER_LOCAL`, `LOCAL_KMS_ENDPOINT` or `LAMBDA_ENDPOINT` (the local-only variables of `07` section 7) | grep of both templates, and a Lambda unit test that the handler ignores `LOCAL_KMS_ENDPOINT` unless `MDOC_ISSUER_LOCAL=true` |

## 9. Deployment order

Rules: nothing depends on the Lambda existing at the time another stack is deployed (no Export or ImportValue, D11), and the CRI flag stays `false` until the grants exist.

1. Decisions are made (OQ-6.1 chain, OQ-6.2 keep D4, OQ-6.3 names). Run the AWS checklist items for the pipeline capabilities, the boundary policy, code signing and endpoints (section 10).
2. CRI repo, one pull request: `document-signing-certificate-issuer/template.yaml` key policy statement (7.1). Merge. The build pipeline redeploys `wallet-doc-sign-cert` in build, and it promotes to integration (no effect there). Grants exist from this point, ahead of any Lambda.
3. Infra repo: add the dev and build entries (5.1, 5.2), plan and apply in the dev and build accounts (manual, by someone with access). Read the stack outputs (checklist command), then set the GitHub secrets and create the SonarCloud project (`05` section 9).
4. CRI repo: merge the `mdoc-issuer/` project (the implementation phases in `11`). Push to main uploads to build, and the build pipeline deploys `wallet-mdoc-issuer` there. Deploy to dev with `dev-deploy.yml` (service `mdoc-issuer`).
5. CRI repo: merge the CRI template change (7.2) with the flag `false` in every environment, so nothing changes at runtime. This deploys through the normal CRI pipeline chain.
6. Verify in dev (smoke check, `07` section 8): flip the dev flag to `true` and deploy the CRI. Confirm a credential. Roll back by setting the flag to `false`.
7. Staging: after the build pipeline has run at least once, read its promotion outputs, add the staging entry (5.3), apply. Then integration (5.4), after the staging pipeline stack exists and its promotion outputs can be read (chain, decided). The artifact then flows through promotion. Flip the flags per environment only after the Lambda exists in that account.
8. Repeat the smoke check in build, staging and integration as each flag is enabled.

Ordering constraints, summarised: key policy (step 2) before the first signing call (step 6); build pipeline outputs before the staging entry; staging outputs before the integration entry (chain); the Lambda deployed in an account before that account's flag is turned on.

## 10. Unknowns to verify (feed `09-aws-verification-checklist.md`)

| ID | Question | Where to look |
|---|---|---|
| U1 | Do the CodePipeline deploy actions of an existing pipeline use `CAPABILITY_NAMED_IAM`? (decides D4's fixed role name) | Account: build and dev. `aws codepipeline get-pipeline --name <pipeline>` and the deploy action configuration `Capabilities` |
| U2 | What does the permissions boundary allow? Does it permit `kms:Sign` on a key in another account, a role with a fixed name, `iam:CreateRole` with that name | Boundary policy ARN (stack parameter `PermissionsBoundary` of an existing stack), `aws iam get-policy-version` |
| U3 | What are the stack outputs of an existing pipeline stack (names of the GitHub role, artifact source bucket, promotion bucket and trigger role)? | `aws cloudformation describe-stacks --stack-name wallet-doc-sign-cert-pipeline --query 'Stacks[0].Outputs'` in build and dev |
| U4 | Does a pipeline without `additional_code_sign_version_arn` deploy a Lambda correctly with code signing enforced? | Look at the code signing config of `wallet-doc-builder` or compare `aws lambda list-code-signing-configs` |
| U5 | Is the `nodejs26.x` runtime available in `eu-west-2`, and can the pipeline's CloudFormation deploy it? | Lambda runtimes documentation for the region, and a first deploy to dev. Task 9 defines the exact CLI command (for example a `sam validate` and `sam build` with SAM CLI 1.174.1, then a dev deploy) |
| U6 | In each account: do `lambda` and `kms` interface endpoints exist in `spoke-vpc`, in which subnets, with which security group ingress and endpoint policy? Can the CRI protected subnets reach them? | `aws ec2 describe-vpc-endpoints`, `describe-security-groups` |
| U7 | Account Lambda concurrency quota and unreserved headroom in each account | `aws lambda get-account-settings` |
| U8 | Is `kms:Sign` allowed by the key policy and `aws:PrincipalArn` condition even when the role does not exist yet (to confirm the ordering claim)? | Key policy update test in a sandbox, or AWS docs |
| U9 | The two promotion values for staging (build outputs) and integration (staging or build outputs) | After step 3 and 7 |
| U10 | Are the `DEV_*`, `BUILD_*` GitHub secrets set in the repository? Is `pr-checks-complete` required in branch protection? | GitHub settings (not checked) |
| U11 | Is the doc-sign key policy currently the one in the template (no console changes)? | `aws kms get-key-policy` in build for key `f74c0aae-...` |
| U12 | The manual `sam deploy` questions from D13 (code signing blocks an unsigned artifact, developer permissions, stack policy, staging bucket) | See `12` section 5a |

## 11. Decisions and open questions

Decided by the user (recorded as D19 in `01-requirements-and-decisions.md`):

| ID | Item | Decision |
|---|---|---|
| OQ-6.1 | Promotion pattern | Chain: build to staging to integration (sections 5.3 and 5.4) |
| OQ-6.2 | Fixed role name | Keep D4 (fixed `RoleName`, key policy by `aws:PrincipalArn` condition). The `ArnLike` fallback in 7.1 is used only if U1 or U2 shows the pipeline or the boundary does not allow it, and that would be a new "needs decision" item |
| OQ-6.3 | Names | Approved as in section 4 |
| OQ-6.4 | Reserved concurrency | Start with 10 in every environment (subject to the account quota check, U7) |
| OQ-6.6 | Log retention | Approved: 3 days in dev, 30 days in build, staging and integration |
| OQ-6.7 | Flag location and rollback | The flag stays in the CRI CloudFormation template. A CRI redeployment to flip it is acceptable. No runtime flag |
| OQ-6.8 | Alias | Yes: `AutoPublishAlias: live` as DSC, and the CRI invokes the unqualified function ARN |

Still open:

| ID | Item | Recommendation | Owner | Blocks |
|---|---|---|---|---|
| OQ-6.5 | `allowed_services` for the new pipeline: `["Lambda","EC2"]` (I3). Not answered | Confirm against the boundary policy (U2) | Platform team | tfvars |
