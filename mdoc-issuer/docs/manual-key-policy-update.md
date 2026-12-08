# Manual key policy update (build account)

## Purpose

Checklist step B1a normally ships the `AllowMdocIssuerLambdaToSign` key policy statement by merging
the change to `document-signing-certificate-issuer/template.yaml`. When that pull request cannot be
merged, this document applies the same statement to the build signing key with the AWS CLI, and
shows how to undo it.

This changes the policy of a signing key in the build account. Only the dev `mdoc-issuer-dev-poc`
Lambda role gets `kms:Sign`, and only through the `aws:PrincipalArn` condition.

## Files

All files stay inside this repo, under `mdoc-issuer/`.

| File                                                       | Committed | What it is                                                                                            |
| ---------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| `docs/key-policy/allow-mdoc-issuer-lambda-statement.json`  | Yes       | The statement to add. It matches the statement in `document-signing-certificate-issuer/template.yaml` |
| `../.key-policy-work`                  | No        | The live policy before the change. This is the rollback file                                          |
| `../.key-policy-work`                     | No        | The live policy plus the new statement                                                                |
| `../.key-policy-work`          | No        | Optional. The live policy after a rollback, for comparison                                            |

`../.key-policy-work` is listed in `mdoc-issuer/.gitignore`. It holds account and role ARNs. It holds
no secrets, but it is not meant to be committed.

## Before you start

- Use build account credentials (`899032468188`), for example the `ApprovedAdmin` profile.
- Run every command from the `mdoc-issuer/` directory.
- `jq` must be installed.
- The role `mdoc-issuer-dev-poc-lambda-role` does not need to exist yet. The condition matches by
  ARN, so the policy can be applied before the Lambda is deployed.

Check the account:

```
aws sts get-caller-identity
```

`Account` must be `899032468188`. If it is `219494607463` (dev), stop and switch profile.

Set the key and the working directory:

```
KEY=arn:aws:kms:eu-west-2:899032468188:key/f74c0aae-5c7a-42e2-a6c1-287aa60e5878
mkdir -p .key-policy-work
```

## Apply

1. Back up the live policy:

   ```
   aws kms get-key-policy --key-id $KEY --policy-name default --region eu-west-2 --query Policy --output text > .key-policy-work/key-policy-backup.json
   ```

2. Check that the backup is what the checklist expects (A10). It must have the statements
   `EnableAccountRoot` and `AllowWalletBEECSTaskRoleToSign`, and no other statement:

   ```
   jq '.Statement[].Sid' .key-policy-work/key-policy-backup.json
   ```

   If the statement is already there, or any other statement is, stop. Do not apply the change.
   The key has drifted from the template and needs a decision.

3. Build the new policy. This keeps the existing statements and adds one:

   ```
   jq --slurpfile s docs/key-policy/allow-mdoc-issuer-lambda-statement.json '.Statement += $s' .key-policy-work/key-policy-backup.json > .key-policy-work/key-policy-new.json
   ```

4. Compare the two files. The only difference must be the new statement:

   ```
   diff <(jq -S . .key-policy-work/key-policy-backup.json) <(jq -S . .key-policy-work/key-policy-new.json)
   ```

5. Apply the new policy:

   ```
   aws kms put-key-policy --key-id $KEY --policy-name default --policy file://$PWD/.key-policy-work/key-policy-new.json --region eu-west-2
   ```

   `put-key-policy` prints nothing when it works.

## Verify (checklist B1b)

```
aws kms get-key-policy --key-id $KEY --policy-name default --region eu-west-2 --output text
```

Expected: three statements.

- `EnableAccountRoot` and `AllowWalletBEECSTaskRoleToSign`, unchanged.
- `AllowMdocIssuerLambdaToSign`: principal `arn:aws:iam::219494607463:root`, action `kms:Sign`,
  `ArnEquals` on `aws:PrincipalArn` `arn:aws:iam::219494607463:role/mdoc-issuer-dev-poc-lambda-role`.

Record in checklist B1a: "applied manually with the CLI, pull request not merged", and the date.

## Undo

Put the backup back. This removes the new statement and nothing else:

```
aws kms put-key-policy --key-id $KEY --policy-name default --policy file://$PWD/.key-policy-work/key-policy-backup.json --region eu-west-2
```

Then check it. The result must match the backup:

```
aws kms get-key-policy --key-id $KEY --policy-name default --region eu-west-2 --query Policy --output text > .key-policy-work/key-policy-after-rollback.json
diff <(jq -S . .key-policy-work/key-policy-backup.json) <(jq -S . .key-policy-work/key-policy-after-rollback.json)
```

No output from `diff` means the key is back to how it was.

After an undo, the Lambda gets `AccessDeniedException` for `kms:Sign`, and credential issuance
through the CRI fails if the CRI flag is on. If the CRI flag is on, run checklist section D first.

If you lost the backup, rebuild the original policy from `document-signing-certificate-issuer/template.yaml` on
`main`: the `EnableAccountRoot` and `AllowWalletBEECSTaskRoleToSign` statements. Compare it with the
live policy before you put it.

## Will a DSC deploy revert this?

I have not seen the `wallet-doc-sign-cert` pipeline run, so this is how CloudFormation behaves in
general.

- CloudFormation updates a resource only when its template properties change from the last
  deployed template. A deploy of `main` that does not touch the key's `KeyPolicy` leaves your manual
  statement in place. Drift detection will show the difference.
- A deploy that changes the key's `KeyPolicy` in any way sends the whole template policy and
  overwrites the manual statement. If that template lacks the statement, the Lambda loses
  `kms:Sign`. Apply the steps above again.
- Merging the pull request later is safe. Its statement is the same as the one applied here, so the
  policy does not change in effect.

To keep the change, merge the pull request. A manual edit alone does not survive a change to
`KeyPolicy`.

## Clean-up

When the PoC finishes, or when the pull request merges:

1. Delete the working files, which are inside this repo but not committed:

   ```
   rm -rf .key-policy-work
   ```

2. If the PoC is abandoned, decide with the checklist (E2) whether to remove the statement. The
   statement is inert without the role. To remove it, run the Undo steps before you delete the backup.
3. `docs/key-policy/allow-mdoc-issuer-lambda-statement.json` is committed. Delete it if the pull request
   merges and the manual path is no longer needed.
