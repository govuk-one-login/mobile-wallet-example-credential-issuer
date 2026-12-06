# Integrate CRI mdoc building with @govuk-one-login/mobile-wallet-mdoc-builder: context

Status: planning abandoned before a solution design or task plan was written.

## Raw prompt from the user 
I want to create a lambda that will install the library in /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder/README.md                                                   
https://www.npmjs.com/package/@govuk-one-login/mobile-wallet-mdoc-builder the lambda needs to create a credential by integrating with                                              
/Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/example-credential-issuer the lambda need to be deployed through                                          
/Users/schoubey/repositories/gds/mobile-wallet-onboarding-products-infra/terraform/env/dev/sam-pipelines.tfvars first in dev and then in other environments. I want you to create  
plan that sequence this works in the dependency order. The plan should have phases. First phase of the plan is to write a solution design, detailing the requirements, approach,   
services affected. Each phase should deliver a part of the plan, phase may contain multiple services involved. Each phase should be further split into steps. Each step builds the
relevant parts of the service. After each step the agent must stop for a review. The agent must provide a convention commit. Before making the plan analyse                        
/Users/schoubey/repositories/gds/mobile-wallet-example-credential-issuer/example-credential-issuer/src/main/java/uk/gov/di/mobile/wallet/cri/credential/CredentialService.java.    
Need to understand how mdoc credentials are built. The java code needs to called the lambda. Read /Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder/README.md to         
undersand the interface to the mdoc library. Interview me to understand the intent so that we have a shared understanding. Read code to answer questions dont assume               
implementation. Ask me question where you have assumptions, make sure you clarify them before proceeding. Ask your questions one at a time with clear options and recommend a way  
forward. When the plan is ready you need to hand the plan to an execution agent that will write the plan to ./integrate-mdoc-lib-with-cri.md

## Initial prompt (summary)

Create a Lambda that installs and wraps `@govuk-one-login/mobile-wallet-mdoc-builder`
(repo: mobile-wallet-mdoc-builder) to build mdoc credentials for the Java example
credential issuer (`example-credential-issuer`, in mobile-wallet-example-credential-issuer).
The Java CRI must call the Lambda. The Lambda is deployed via the SAM pipelines in
mobile-wallet-onboarding-products-infra (`terraform/env/<env>/sam-pipelines.tfvars`),
dev first, then the other environments.

The requested plan had phases, with phase 1 as a solution design (requirements,
approach, services affected). Each phase is split into steps. The agent stops after
every step for review and provides a conventional commit. The plan was to be handed
to an execution agent that writes it to `./integrate-mdoc-lib-with-cri.md`.
The requirements were gathered through a one-question-at-a-time interview, with options
and a recommendation each time.

## Decisions made

1. Scope: SIMPLE_MDOC move to the Lambda, with the
   Java builder kept as a fallback behind a feature flag. (Later refined by the
   findings below; the per-type flag question, Q6, was left unanswered.) MOBILE_DRIVING_LICENCE is out of scope
2. Invocation: the Java CRI calls the Lambda directly with the AWS SDK `LambdaClient`.
   The ECS task role (`WalletBEECSTaskRole`) gets `lambda:InvokeFunction`, and the
   function ARN is passed as an env var. No API Gateway.
3. Signing and certificates: the Lambda signs with KMS. Java reads the signing
   certificate (via `CertificateProvider`) and sends it in the payload. The Lambda
   needs only `kms:Sign`, with no S3 access.
4. Cross-account KMS: the Lambda execution role gets a fixed `RoleName` per
   environment. The build-account doc-signing key policy allows it through a condition
   on `aws:PrincipalArn`, with the dev and staging account roots as principals. This
   differs from the CRI pattern, which hardcodes ECS task role ARNs, including random
   suffixes, in the key policy. It needs one redeploy of the `doc-sign-cert` stack in
   the build account, but no ordering dependency.
5. Location and deployment: a new SAM project directory in the CRI repo, with a new
   pipeline `wallet-mdoc-builder-pipeline`. Entries go in the dev, build, staging and
   integration tfvars. Dev doesn't promote. Build promotes to staging and integration.
   Staging's `allowed_services` needs `Lambda` added.
6. Runtime: Node.js 26 (`nodejs26.x`, confirmed as a supported Lambda runtime). Follow
   the layout of `document-signing-certificate-issuer`. Check that a Node 26-compatible
   Dynatrace layer exists.

## Further questions - 
The plan was interuped so any further questions on the design need to be evaluated.

## Findings

CRI (Java):
- CredentialService gets a status list index for MDL and SIMPLE_MDOC, then
  CredentialHandlerFactory picks a handler. MdocCredentialBuilder builds namespaces
  (by reflection over @Namespace fields), the MSO, and the COSE_Sign1, and returns
  base64url CBOR.
- Java signs with KMS using MessageType.DIGEST and ECDSA_SHA_256, converts DER to
  P1363, and reads sign/<keyId>/certificate.pem from the certificates bucket.
- Dev, build and staging all use the build-account key and bucket (899032468188).
  Integration uses its own (228170791542).

Library gaps for MDL:
- Latin-1 only (Welsh characters such as ŵ and ŷ would be rejected), and strings must
  be 1 to 150 characters. This is an accepted deviation
- keyAuthorizations is omitted from deviceKeyInfo, and Java includes it. This changes
  the MDL's bytes. Java CRI will remove it in the future, change is inflight. This is an accepted deviation
- Stricter validation: validUntil must be in the future and expectedUpdate must be at
  or before validUntil.

Lambda mapping requirements:
- Set dateFormat FullDate (tag 1004) on date fields, built at UTC midnight.
- Domain logic moves out of Java: date parsing, age_over_18/21/25, address join, portrait
  base64 decoding, namespace assignment (ISO vs GB), skipping empty optionals, and
  snake_case naming.
- Sign by hashing with SHA-256 in the callback and calling KMS with DIGEST. RAW is
  limited to 4096 bytes, and toBeSigned includes the whole MSO.

Checked and equivalent: protected header, leaf-only x5chain, tdate truncation to
seconds, MSO top-level fields, COSE key encoding, IssuerSignedItem structure.
Not read: StatusSerializer, COSEUnprotectedHeaderSerializer, DigestIDGenerator.
A byte-level comparison test would cover these.

## If resumed

Start from Q6. The agreed deployment order is: dev pipeline, build (including the
doc-sign-cert key policy redeploy), then staging and integration.

## Agent must
- re-analyse all code
- Validate the design decisions so that they make sense in the code
- 