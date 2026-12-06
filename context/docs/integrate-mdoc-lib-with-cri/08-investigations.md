# 08 Investigations (findings log)

Status: Draft. Task 2 section complete. Sections for Tasks 3, 5 and 6 are placeholders.
Depends on checklist results: no (repo-only findings).

Java paths below are relative to `example-credential-issuer/src/main/java/uk/gov/di/mobile/wallet/cri/`. Library paths are relative to `/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder/src/`. Library findings here are limited to what was needed to compare encodings. Task 3 will cover the library in full.

## Task 2: Java CRI mdoc path

### 2.1 Call path for SIMPLE_MDOC

1. `credential/CredentialService.getCredential` verifies the access token and proof JWT, then loads the document. For a normal credential it reads the offer from the data store and the document from `DocumentStoreClient`. For a refresh credential (`credentialIdentifier == null`) it calls `loadRefreshCredential`.
2. `expiry = CredentialExpiryCalculator.calculateExpiry(document)` = now + `credentialTtlSeconds`, in epoch seconds. It is used for the status list and the stored credential's `timeToLive`.
3. For `MOBILE_DRIVING_LICENCE` and `SIMPLE_MDOC` it calls `statusListClient.getIndex(expiry)`. This happens BEFORE the credential is built.
4. `CredentialHandlerFactory.createHandler(vcType)` returns `SimpleMdocHandler`.
5. `SimpleMdocHandler.buildCredential` does `mapper.convertValue(documentStoreRecord.getData(), SimpleDocument.class)`, then `mdocBuilder.buildCredential(document, proofData.publicKey(), statusListInformation.orElseThrow(), documentStoreRecord.getCredentialTtlSeconds())`. This is the 4-argument overload, so `expectedUpdateSeconds` is `Optional.empty()`. `DocumentStoreRecord` has an optional `expectedUpdateSeconds`, but `SimpleMdocHandler` does not pass it on.
6. `MdocCredentialBuilder.buildCredential`: `NamespacesFactory.build` -> `IssuerSignedFactory.build` -> `CBOREncoder.encode(issuerSigned)` -> Base64URL without padding.
7. `IssuerSignedFactory.build`: `MobileSecurityObjectFactory.build` -> encode MSO -> `ArnUtil.extractKeyId(documentSigningKey1Arn)` -> `CertificateProvider.getSigningCertificate(keyId)` (S3 `sign/<keyId>/certificate.pem`) -> `COSESigner.sign(msoBytes, certificate)`.
8. `CredentialService` catches `SigningException | MdocException | ObjectStoreException | CertificateException | StatusListClientException | IllegalArgumentException | IOException` (and others) and throws `CredentialServiceException("Failed to issue credential due to an internal error")`. A Lambda failure must map to the same exception (D10).

Wiring in `ServicesFactory`: one shared `CBOREncoder`, one shared `IssuerSignedItemFactory(new DigestIDGenerator())`, `ValueDigestsFactory(cborEncoder, "SHA-256")`, `ValidityInfoFactory()` (system clock), `COSESigner(cborEncoder, kmsService, getDocumentSigningKey1Arn())`, `CertificateProvider(s3Service, getCertificatesBucketName())`. The `SimpleDocument` builder uses docType `CredentialType.SIMPLE_MDOC.getType()`, which is `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1`.

Config in `services/ConfigurationService`: `DOCUMENT_SIGNING_KEY_1_ARN` (default is a localstack ARN), `CERTIFICATES_BUCKET_NAME` (default `certificates`), `KMS_ENDPOINT`, `STATUS_LIST_URL`, `STATUS_LIST_CLIENT_ID`.

### 2.2 Input: SimpleDocument

`credential/mdoc/simple_mdoc/SimpleDocument.java`, built from the document store `data` map by Jackson:

| JSON field (snake_case) | Java type after construction | Namespace | Notes |
|---|---|---|---|
| `family_name` | String | `org.iso.18013.5.1` | Required (`requireNonNull`) |
| `given_name` | String | ISO | Required |
| `portrait` | byte[] | ISO | Required. Standard Base64 (`Base64.getDecoder()`) decoded to bytes |
| `birth_date` | LocalDate | ISO | Required. Parsed with `dd-MM-yyyy` |
| `issue_date` | LocalDate | ISO | Required. `dd-MM-yyyy` |
| `expiry_date` | LocalDate | ISO | Required. `dd-MM-yyyy` |
| `issuing_country` | String | ISO | Required |
| `document_number` | String | ISO | Required |
| `type_of_fish` | String | `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1` | Required |
| `number_of_fishing_rods` | int | SIMPLE_MDOC namespace | Primitive, so missing means 0, not an error |

Other facts:
- Element order within a namespace is the field declaration order above (`getDeclaredFields`). Java does not guarantee this order formally, but HotSpot returns declaration order in practice.
- Namespace order in the output is `Collectors.groupingBy` into a `HashMap`, so it is not deterministic by contract. The `LinkedHashMap` in `NamespacesFactory` only preserves what `groupingBy` returned.
- Element identifiers come from `CamelToSnake`, which reproduces the JSON names.
- A date that fails to parse throws `DateTimeParseException` (an `IllegalArgumentException`) inside `mapper.convertValue`, which `CredentialService` turns into `CredentialServiceException`.
- Refresh credentials come from `src/main/resources/refresh_credentials/<id>.json`. The SIMPLE_MDOC file is about 50 KB (portrait is most of it), with `{{UNIQUE_DOCUMENT_NUMBER}}` replaced by `"RFH" + 6 digits`, and `credentialTtlSeconds` 2592000 (30 days). Payload size is far below the 6 MB Lambda synchronous limit for this fixture. The real document store portrait size is not known (risk 6 stays open for non-fixture data).

### 2.3 Encoding-equivalence table (Java vs library)

Library column is from reading `src/` in the mdoc builder (`mso/buildMso.ts`, `issuerSigned/*`, `issuerAuth/*`, `deviceKey/deviceKey.ts`, `validityInfo/buildValidityInfo.ts`, `cbor/cbor.ts`). Classification: Equal, Accepted (existing decision D7), To resolve, New.

| # | Element | Java | Library | Class |
|---|---|---|---|---|
| E1 | Final output | Base64URL no padding of CBOR `{nameSpaces, issuerAuth}` | `MdocOutput.asBase64Url()`; map keys `nameSpaces`, `issuerAuth` in the same order | Equal (Task 3 to confirm no padding) |
| E2 | `IssuerSignedItem` | Tag 24 over bytes of map `{digestID, random, elementIdentifier, elementValue}` in that order (`IssuerSignedItemWriter`) | Same four keys, same order, tag 24 | Equal |
| E3 | `random` salt | 16 bytes, `SecureRandom` | 16 bytes, `randomBytes` | Equal (random by design) |
| E4 | `digestID` | `DigestIDGenerator`: one instance for the whole app. Random start in [0, 2^30), random increment 1..98, then `number += increment`. IDs are sequential-ish and increase across namespaces and across credentials (the generator is shared and not thread-safe) | Random 31-bit value (`readUInt32BE >>> 1`), unique per namespace, regenerated on collision | New (different distribution). Both are valid under ISO 18013-5. Not byte-comparable. See 2.6 |
| E5 | `elementValue` for dates | `LocalDate` -> tag 1004 + `ISO_LOCAL_DATE` string | `dateFormat: FullDate` -> tag 1004 `YYYY-MM-DD` from UTC fields | Equal if the Lambda builds the `Date` at UTC midnight (as noted in the context file) |
| E6 | `elementValue` for portrait | byte string | `Uint8Array` -> byte string | Equal |
| E7 | `elementValue` for `number_of_fishing_rods` | CBOR integer (`int`) | JS `number` integer -> CBOR integer. Task 3 to confirm cbor2 does not emit a float for whole numbers (cbor2 encodes safe integers as ints) | Equal, confirm in Task 3 |
| E8 | Namespace order in `nameSpaces` and `valueDigests` | `HashMap` order from `groupingBy` (not by contract) for `nameSpaces`. `valueDigests` is also a `HashMap` | Input `Map` insertion order, no sorting (cbor2 default) | New. Order is determined by the Lambda. Java's order is undefined, so a byte comparison cannot depend on it |
| E9 | Digest order inside a namespace in `valueDigests` | `TreeMap`, sorted ascending by digest ID | Map insertion order (item order, so random digest ID order) | New. Order differs. Valid CBOR but not byte-equal |
| E10 | `valueDigests` hash | SHA-256 over the encoded tag-24 item (`ValueDigestsFactory` encodes the `IssuerSignedItem`, which the serializer writes with the tag 24 wrapper) | SHA-256 over `tag24Bytes` (`digestItem(tag24Bytes)`) | Equal |
| E11 | MSO top-level key order | `version`, `digestAlgorithm`, `valueDigests`, `deviceKeyInfo`, `docType`, `validityInfo`, `status` (`MobileSecurityObjectWriter`) | `version`, `digestAlgorithm`, `valueDigests`, `deviceKeyInfo`, `validityInfo`, `status`, `docType` (`buildMso.ts`) | New. `docType` is in a different position, so MSO bytes can never match Java byte for byte. This also changes the COSE payload and the signed bytes |
| E12 | MSO wrapper | Tag 24 over the MSO bytes, used as COSE payload | Tag 24 over the MSO bytes, used as COSE payload | Equal |
| E13 | `deviceKeyInfo` | `{deviceKey: {1:2,-1:1,-2:x,-3:y}, keyAuthorizations: {nameSpaces:[...]}}` | `{deviceKey: {1:2,-1:1,-2:x,-3:y}}` | Accepted (D7). Java will remove `keyAuthorizations` separately. Until then bytes differ |
| E14 | COSE key coordinates | `COSEKeyFactory`: P-256 only, x and y fixed to 32 bytes | `buildDeviceKeyInfo`: SPKI import, P-256 only, `padCoordinate` to 32 bytes | Equal |
| E15 | `validityInfo` key order | `signed`, `validFrom`, `validUntil`, then `expectedUpdate` if present | Same order | Equal |
| E16 | `validityInfo` values | `signed = validFrom = clock.instant()`, `validUntil = now + ttl`. Each `Instant` is truncated to seconds, tag 0, ISO string with `Z` | `signed = new Date()`, `validFrom = max(signed, earliestValidFrom)`, `validUntil` passed in by the caller. `tdate` strips milliseconds with a regex (`.123` removed, not rounded) and uses `toISOString`, ending in `Z`. Truncation equals Java's `truncatedTo(SECONDS)` | Equal in form. `signed` cannot be injected, so a test needs a fake clock (e.g. `vi.useFakeTimers`) |
| E17 | `validUntil` semantics | now + `credentialTtlSeconds` computed at sign time inside Java | Lambda must compute `validUntil = now + credentialTtlSeconds` itself and library requires it to be in the future | Accepted (D7: stricter validation). A time skew risk is recorded in 2.5 |
| E18 | `expectedUpdate` | Supported by `MdocCredentialBuilder` overload, not used by `SimpleMdocHandler` | `validity.expectedUpdate` supported | Equal. Not part of the SIMPLE_MDOC contract now. Contract should leave it out or keep it optional (Task 4) |
| E19 | `status` | `{status_list: {idx, uri}}` (`StatusSerializer`). `idx` is an `Integer` | `{status_list: {idx, uri}}`, same order | Equal |
| E20 | Protected header | `{1: -7}` encoded to bytes, wrapped as a byte string | `{1: -7}` encoded to bytes (`buildProtectedHeader`) | Equal |
| E21 | Unprotected header | `{33: <leaf cert DER bytes>}` (`COSEUnprotectedHeaderSerializer`), byte string, not an array | `{33: certificateChain[0]}`, byte string | Equal |
| E22 | `Sig_Structure` | `["Signature1", protectedHeaderBytes, empty bytes, payload]` | `buildToBeSigned` (Task 3 to confirm same shape) | Equal (to confirm) |
| E23 | Signature | SHA-256 of toBeSigned, KMS `DIGEST` + `ECDSA_SHA_256`, DER to P1363 via BouncyCastle `PlainDSAEncoding` (fixed 32+32 bytes) | Caller's `SigningFunction` returns 64-byte `r\|\|s`. Lambda must left-pad `r` and `s` to 32 bytes each when converting DER | Equal if the Lambda pads. ECDSA is randomised, so signatures differ per run even for identical input |
| E24 | Certificate | Leaf only, `certificate.getEncoded()` (DER) | `certificateChain[0]` | Equal |
| E25 | `issuerAuth` | Array of `[protected bytes, unprotected map, payload bytes, signature bytes]` | `[protectedHeader, unprotectedHeader, msoBytes, signature]` | Equal |
| E26 | Strings | Any Unicode string, no length limit in Java | Latin-1 only, 1 to 150 characters | Accepted (D7) |
| E27 | Null serialisation | `NON_ABSENT`. Empty `Optional` fields are skipped in `NamespacesFactory` | Not applicable to the six required fields | Equal for SIMPLE_MDOC (no optional fields) |

### 2.4 Confirmed and new deviations

Confirmed (already in D7): E13 (`keyAuthorizations`), E17 (validity), E26 (Latin-1 and 1 to 150 characters).

New, found by this task:
- N1 (E11): MSO key order differs (`docType` position). This makes byte-for-byte equality of the whole credential impossible, whatever fixed signer, key and clock are used.
- N2 (E4, E8, E9): digest IDs, namespace order and digest order within `valueDigests` are all non-deterministic or ordered differently. A fixed random source on the Java side would be needed even to attempt equality, and the library does not allow injecting random values.
- N3: `numberOfFishingRods` is a primitive `int` in Java, so a missing field becomes 0 silently. The Lambda contract should make the field required (Task 4), which is stricter than today.
- N4: `DigestIDGenerator` is a single shared instance. This is a Java-side concern only and is not carried over.

### 2.5 Other findings that affect later tasks

- Wasted status list index (risk 8): `statusListClient.getIndex(expiry)` runs before the build, so a failed Lambda call (including its retry) leaves an allocated index unused. Java already has the same property if signing or S3 fails after the index call, so the Lambda adds a new way to hit it but not a new class of problem. Record as accepted unless the user wants it fixed.
- Clock and TTL (risk 9): the status list `expiry` is computed from `Clock.systemDefaultZone()` in `CredentialExpiryCalculator`. Then the credential's `validUntil` is computed again later, in `ValidityInfoFactory` today and in the Lambda under this design. They differ by the time between the two calls (plus Lambda cold start and retry). Java has the same skew already, but the Lambda adds network time. The design should send `credentialTtlSeconds` and let the Lambda compute `validUntil` (as R5 says), and note the skew as accepted.
- Signing key and certificate: the cert key id is the KMS key id taken from the key ARN (`ArnUtil.extractKeyId`), so Java must resolve the certificate itself and pass DER bytes. The Lambda gets the full key ARN (the Java `COSESigner` also passes the full ARN as `keyId` to `SignRequest`).
- Thread-safety: `DigestIDGenerator` mutates `number` with no synchronisation. Not in scope.
- Error mapping: Java catches `SigningException`, `MdocException`, `CertificateException`, `ObjectStoreException` today. With the flag on, the certificate fetch stays in Java, and a Lambda failure becomes a new failure type that must also end in `CredentialServiceException` (needs a catch clause or a wrapper exception, to define in Task 4).
- Local development: the Java defaults point at localstack (`KMS_ENDPOINT` `http://localhost:4559`). With the flag off, nothing changes. Task 8 decides whether a Lambda stub is needed.
- Not read in Task 2: the ECS request timeout and any Dropwizard timeout config (Task 8), the CRI `template.yaml` for env vars and task role (Tasks 6 and 7), and existing Java tests for golden bytes. `src/test` was not scanned.

### 2.6 Decision D8: structural matching replaces byte-level matching (DECIDED; nice-to-have, lower priority)

Exact byte equality with the Java output is not achievable:
1. MSO key order differs (N1). The library fixes the order, and changing Java would change production bytes.
2. Digest IDs, namespace order and digest order differ (N2). The library has no hook to fix them.
3. `deviceKeyInfo` differs until Java removes `keyAuthorizations` (E13).
4. ECDSA signatures are randomised.

Decision (user, after Task 2): drop byte-level matching and use structural matching (former option A). The user then ranked it NICE-TO-HAVE, LOWER PRIORITY: it is not a gate before the dev rollout and blocks nothing. Task 8 documents it as an optional section and the implementation outline places it after the core phases. If built, it should be a long-lived contract test (shared fixtures, one Java test and one Lambda test checking the same committed normalised expected form, kept while both builders exist), plus a one-off dev smoke check that is part of rollout, not of this item. Without it, equivalence rests on the library's own tests, the dev smoke check and review of the 2.3 table. The requirements it must meet:
- Build the same SimpleDocument, device key, status list entry and TTL through the Java builder and the Lambda, with a fixed clock and the same signing key.
- Decode both outputs as CBOR. Unwrap the tag 24 `IssuerSignedItem`s and the MSO.
- Compare as data, not bytes: namespaces (as a set), and per namespace the set of `(elementIdentifier, elementValue, CBOR tag)` including tag 1004 on dates and byte-string type for the portrait; MSO `version`, `digestAlgorithm`, `docType`, `deviceKeyInfo.deviceKey` (COSE key), `validityInfo` (given the fixed clock), `status.status_list`; protected header, unprotected header (`x5chain` is the same leaf certificate) and the `Sig_Structure` layout.
- Normalise or ignore: `digestID`, `random`, map key order, namespace order, digest order, `keyAuthorizations` (until Java removes it), and the signature bytes.
- Verify on BOTH outputs: every `valueDigests` entry equals SHA-256 of the corresponding tag 24 item bytes, and the COSE_Sign1 signature verifies against the certificate's public key (this replaces byte-matching of the signed content).
- Not covered by this test, and covered by the library's own tests instead: exact byte layout of each CBOR element.

Options B and C (partial byte matching, changing the library) are not pursued. The risk register (Task 10) records only the residual risk: a difference in the normalised list could hide a real defect, so the list must be reviewed with the test.

## Task 3: mdoc builder library

Not started.

## Task 5: CI/CD and tooling

Not started.

## Task 6: Infra repo and deployment mechanics

Not started.
