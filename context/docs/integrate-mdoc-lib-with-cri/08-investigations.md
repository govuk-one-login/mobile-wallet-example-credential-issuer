# 08 Investigations (findings log)

Status: Reviewed (Task 11, ready for sign-off). Findings log for Tasks 2, 3, 5, 6, 7 and 8, plus the re-runs after D16.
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

Sources: `/Users/schoubey/repositories/gds/mobile-wallet-mdoc-builder` (README, `docs/validation-rules.md`, `docs/component-architecture.md`, `src/`, `package.json`, `tsdown.config.ts`, git history) and the published tarball of 0.2.0 (downloaded to a temporary directory with `npm pack`, inspected, then deleted). Nothing in the library repo was changed.

### 3.1 Local checkout is NOT the published 0.2.0 (important)

`npm view` shows one published version line: `0.0.0`, `0.1.0`, `0.2.0` (dist-tag `latest` = 0.2.0, published 2026-09-30). The local checkout's `package.json` also says `0.2.0`, but HEAD (`feb468e`) is 31 commits past the `v0.2.0` tag. Differences that matter:

| Aspect | Published 0.2.0 (tag `v0.2.0`) | Local HEAD |
|---|---|---|
| `deviceKeyInfo` | Includes `keyAuthorizations: {nameSpaces: [...]}`. Confirmed in the published `dist/index.js` (4 matches) and in the tag's `src/deviceKey/deviceKey.ts` | Omitted. `buildDeviceKeyInfo(spkiBytes)` takes no namespace list |
| Map and array-of-map values | Homogeneous only | Mixed primitive types allowed (`feat: allow mixed value types...`) |
| Dependencies | `cbor2` 2.3.0, `zod` 4.4.3 | `cbor2` 2.4.2, `zod` 4.6.7 |
| Version string | 0.2.0 | 0.2.0 (unreleased changes under the same number) |

Consequences:
- D7 says `keyAuthorizations` is omitted from the library output, and that Java will remove it separately. That is true only for unreleased code. The published 0.2.0 still emits it, so a Lambda built from the published package would match Java on this point today, and a Lambda built from the local checkout would not. Which one is wanted was a new open question (OQ-3.1 below), now decided as option c (D18). D7 itself is left unchanged: `keyAuthorizations` stays emitted until a later library release is pinned.
- During development (D9) the Lambda tests the local HEAD, while pipelines deploy the published package. The two behave differently, so the cutover step (doc 12) must re-run tests against the pinned published version, and a library release containing the HEAD changes is needed before the two agree.
- For SIMPLE_MDOC, the mixed-value feature is not used (all values are primitives), so the other differences do not affect behaviour.
- MSO key order is the same in 0.2.0 and HEAD (`docType` last), so finding N1 holds for both.

### 3.2 Public interface summary

Single entry point `buildMdoc(input: MdocBuilderInput, sign: SigningFunction): Promise<Mdoc>`. Exports (from `src/index.ts`): `buildMdoc`, `DateFormat` (`FullDate = 0`, `DateTime = 1`), `MdocBuilderError`, and the types `PrimitiveElementValue`, `DataElementValue`, `DataElement`, `NameSpaces`, `CredentialValidity`, `StatusList`, `MdocBuilderInput`, `SigningFunction`, `Mdoc`, `ValidationError`.

```ts
interface MdocBuilderInput {
  documentType: string;                              // 1..128, Latin-1
  nameSpaces: Map<string, DataElement[]>;            // >=1 namespace; key 1..256 Latin-1; 1..256 elements each
  deviceKey: Uint8Array;                             // SPKI DER, P-256 only, 1..2048 bytes
  credentialValidity: { earliestValidFrom?: Date; validUntil: Date; expectedUpdate?: Date };
  statusList: { idx: number; uri: string };          // idx integer 0..4294967295; uri valid URL <=2048; strict (no extra keys)
  certificateChain: [Uint8Array, ...Uint8Array[]];   // DER, each 1..8192 bytes; only [0] is used
}
interface DataElement { elementIdentifier: string; elementValue: DataElementValue; dateFormat?: DateFormat }
type SigningFunction = (toBeSigned: Uint8Array) => Promise<Uint8Array>; // must return 64-byte r||s
interface Mdoc { asBase64Url(): string; asHex(): string; asBytes(): Uint8Array }
```

Behaviour:
- Order inside `buildMdoc`: validate (all violations collected) -> device key -> issuer signed items and digests -> validity -> MSO -> sign and issuerAuth -> assemble.
- `signed` and `validFrom` are taken from `new Date()` at build time and cannot be injected. `validUntil` must be strictly in the future. `earliestValidFrom` must be before `validUntil`.
- The signer receives the COSE `Sig_Structure` bytes (not a hash). For KMS the callback must SHA-256 them and call KMS with `DIGEST` (D3), then convert DER to 64-byte `r||s` with fixed 32-byte padding.
- Errors: only `MdocBuilderError` (`name` = `"MdocBuilderError"`, optional `violations: {field, message}[]`, optional `cause`). Cases: validation failure (message `Input validation failed`), device key import or non-EC or non-P-256, signing function threw (message `Signing function threw an error`, `cause` set), non-`Uint8Array` return, or length not 64. The library does not distinguish a throttled KMS call from any other signer failure: the original error is only in `cause`. The Lambda must classify retryable errors itself, from the `cause` (Task 4).
- Output: `asBase64Url()` (is the CRI credential format; the Java builder uses Base64URL with no padding. Padding in the library output is to be confirmed in a test, as it was not read), `asHex()`, `asBytes()`.
- Library never decodes or verifies mdocs. Only the first certificate is used.
- Validation limits relevant to SIMPLE_MDOC: strings 1..150 Latin-1 (empty strings rejected, unlike Java), `Uint8Array` 1..1,572,864 bytes (1.5 MB; portrait limit), numbers within the safe-integer range, `dateFormat` allowed only on date-typed values.

### 3.3 Packaging and consumption

- Name `@govuk-one-login/mobile-wallet-mdoc-builder`, `"type": "module"`, dual format: `exports["."]` has `import` (`dist/index.js`, types `index.d.ts`) and `require` (`dist/index.cjs`, types `index.d.cts`). `main` = `dist/index.cjs`, `types` = `dist/index.d.ts`. `files` = `["dist"]`. No `module` field.
- Build: `tsdown` (`format: ["esm","cjs"]`, `dts`, `sourcemap`, `clean`, `hash: false`). Not bundled: runtime dependencies stay external (`zod`, `node:crypto`, `cbor2` imports are present in `dist/index.js`).
- Runtime dependencies: `cbor2`, `zod`, both pinned exactly in the library. Node built-ins: `node:crypto` (`randomBytes`, `createPublicKey`), global `crypto.subtle` and `Buffer`. No native addons.
- Engines: `node >=22`. The library `.nvmrc` is 22.22.2. The target Lambda runtime is `nodejs26.x` (D6), which satisfies `>=22`. The library has not been tested on Node 26 as far as this repo shows (CI Node version in its workflows was not read). Recorded as a risk for Task 5 and a checklist item.
- esbuild bundling (SAM `BuildMethod: esbuild`, as in `document-signing-certificate-issuer/template.yaml`: `Minify: true`, `Target: es2020`, `MainFields: module,main`): the library has an `exports` map, which esbuild uses before `mainFields`. Resolution picks the `import` or `require` condition from how the Lambda imports it. All three dependencies are plain JS with no dynamic requires seen in `dist/index.js`. Not tested by building. Items to verify during implementation: (a) `Target: es2020` is lower than what the library ships; esbuild down-levels syntax, but anything it cannot (e.g. top-level await, `Uint8Array` type behaviour) would fail the build, (b) `node:crypto` stays external under `platform: node`, (c) the output format with `"type": "module"` in the Lambda `package.json`, (d) minification does not break `error.name` or `instanceof MdocBuilderError` (the Lambda should check `error.name` as well as `instanceof`).
- Registry: the package is public. `https://registry.npmjs.org/@govuk-one-login%2fmobile-wallet-mdoc-builder` returns 200 without authentication, and `npm pack` of 0.2.0 works. The sibling Lambda's `.npmrc` sets `engine-strict=true`, `ignore-scripts=true` and `minReleaseAge=7d`. A library release has to be at least 7 days old before it can be installed in a project with that `.npmrc`, and Dependabot has a 7-day cooldown too. 0.2.0 is well over 7 days old.
- Version to pin: `0.2.0`, exact, no `^` or `~` (rule: exact versions). It is the only version with the full feature set that is published, and there is no newer one. Decided (D18, OQ-3.1 option c): pin `0.2.0` now. When D7's omission of `keyAuthorizations` is wanted, pin a later release that contains the HEAD changes, once published.
- Dependabot: add an `npm` ecosystem entry for the new Lambda directory in `.github/dependabot.yml` (the existing entries use a weekly Monday schedule, `cooldown` 7 days, label `dependencies` and commit prefix `chore`). Task 5 covers the file-by-file changes.

### 3.4 Mapping: SimpleDocument JSON to MdocBuilderInput

Request field names in the left column other than the SimpleDocument fields (`docType`, `deviceKey`, `signingCertificate`, `credentialTtlSeconds`, `statusList`, `keyArn`, `schemaVersion`) are provisional. Task 4 fixed them in `03-lambda-contract.md` as: `context.docType`, `context.deviceKey`, `context.signingCertificate`, `context.signingKeyArn` (was `keyArn`), `context.statusList.{idx,uri}`, `context.credentialTtlSeconds`, and the document under `document`.

Constants: `documentType` = `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1` (from the request `docType`; 76 characters, within 128). ISO namespace = `org.iso.18013.5.1`. SIMPLE_MDOC namespace = `uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1`.

| Source (request) | Target in `MdocBuilderInput` | Transformation and validation done by the Lambda |
|---|---|---|
| `docType` | `documentType` | Pass through. Lambda should check it is one it supports |
| `family_name` | `nameSpaces[ISO]`, `elementIdentifier: "family_name"`, string | Required. Library: 1..150, Latin-1 |
| `given_name` | ISO, `given_name`, string | Same |
| `portrait` (standard Base64 string) | ISO, `portrait`, `Uint8Array` | Decode with strict standard Base64, as Java `Base64.getDecoder()` does (`Buffer.from(x, "base64")` is lenient and silently skips bad characters, so validate the alphabet and padding first). Library: 1 byte to 1.5 MB |
| `birth_date` (`dd-MM-yyyy`) | ISO, `birth_date`, `Date` + `dateFormat: FullDate` | Parse to year, month, day. Build `new Date(Date.UTC(y, m-1, d))`, then check the parts round-trip (`Date.UTC` rolls 31-02 into March). The library formats FullDate from UTC fields, so UTC midnight is required |
| `issue_date` | ISO, `issue_date`, `Date` + `FullDate` | Same |
| `expiry_date` | ISO, `expiry_date`, `Date` + `FullDate` | Same. Note this is a document field, unrelated to `validUntil` |
| `issuing_country` | ISO, `issuing_country`, string | Required, Latin-1, 1..150 |
| `document_number` | ISO, `document_number`, string | Same |
| `type_of_fish` | `nameSpaces[SIMPLE_MDOC]`, `type_of_fish`, string | Same |
| `number_of_fishing_rods` | SIMPLE_MDOC, `number_of_fishing_rods`, number | Must be an integer. The library accepts any safe number and `cbor2` would encode a fraction as a float, so the Lambda must reject non-integers. Java accepts only `int` (32-bit). Schema should require it (N3) |
| `deviceKey` (base64 SPKI) | `deviceKey` | Decode Base64 to `Uint8Array`. Java sends `ECPublicKey.getEncoded()`, which is X.509 SPKI DER |
| `signingCertificate` (base64 DER) | `certificateChain: [der]` | Decode. Java sends `X509Certificate.getEncoded()` |
| `credentialTtlSeconds` | `credentialValidity.validUntil` | `new Date(Date.now() + ttl * 1000)`. Must be in the future, so `ttl >= 1`. Java accepts any `long` incl. 0 or negative. Make this explicit in the contract |
| `statusList.idx` | `statusList.idx` | Integer 0..4294967295 (Java sends `Integer`) |
| `statusList.uri` | `statusList.uri` | Valid URL, <= 2048 characters |
| `keyArn` | not in `MdocBuilderInput` | Used only by the signing callback (`KeyId`) |
| `schemaVersion` | not in `MdocBuilderInput` | Checked by the Lambda handler (Task 4) |
| (none) | `credentialValidity.earliestValidFrom`, `expectedUpdate` | Not sent for SIMPLE_MDOC. Java's `SimpleMdocHandler` passes no `expectedUpdateSeconds` today. The contract can add an optional field later |

Element order inside each namespace: use the order in Task 2 section 2.2 (ISO: `family_name`, `given_name`, `portrait`, `birth_date`, `issue_date`, `expiry_date`, `issuing_country`, `document_number`). The order does not affect validity, but keeping it avoids needless differences. Namespace insertion order is fixed by the Lambda (Java's is undefined).

Java's `parseDate` uses `DateTimeFormatter.ofPattern("dd-MM-yyyy")` with the default SMART resolver. SMART mode may accept an out-of-range day such as 31-04 by clamping it, while the Lambda would reject it. The exact Java behaviour was not run. It is recorded as a low-risk difference: the Lambda is stricter.

### 3.5 Library gaps and constraints found

- G1: published 0.2.0 emits `keyAuthorizations` (see 3.1). Contradicts the assumption in D7.
- G2: strings must be non-empty, so an empty `type_of_fish` or name passes Java and fails the Lambda. Part of D7's stricter validation.
- G3: the signer error is opaque (`cause` only). Retry classification is the Lambda's job.
- G4: `signed` cannot be injected, so deterministic tests need fake timers.
- G5: the library has no hook to inject digest IDs or salts (see N2).
- G6: input errors name the `field` and `message` and never echo the value in `message` for the rules read, but Zod default messages for wrong types were not checked for value leakage. The Lambda should log `violations` field paths only (PII rule, Task 4).

### 3.6 Open questions raised by Task 3

- OQ-3.1 (decided by the user: option c, recorded as D18): pin published `0.2.0` now, and bump after a library release that contains the HEAD changes (such as `keyAuthorizations` omitted). Until then the Lambda output includes `keyAuthorizations` and matches Java today. The cutover to a newer pin follows `12-local-library-install.md` section 8.
- OQ-3.2: confirm the library on Node 26 (library CI Node version unread). Closed by a test run during implementation and by the checklist.
- OQ-3.3: confirm `asBase64Url()` has no padding (Java uses no padding). Closed by a unit test in the Lambda.

## Task 5: CI/CD and tooling

Findings are in `05-cicd-and-tooling.md` (section 2, C1 to C12, and section 3). Summary of the evidence:

- Workflows are consolidated: `pull-request-checks.yml`, `push-to-main.yml` and `dev-deploy.yml` hold per-service jobs. Push to main uploads a signed, built SAM artifact to the build account's artifact bucket with `devplatform-upload-action`, which triggers the pipeline from `terraform/stacks/sam-pipelines`. Dev is reached through `dev-deploy.yml`.
- Blocker found by test: the pinned SAM CLI (`1.160.0` default; `1.166.2` tested locally) rejects `nodejs26.x` in `sam build` and in `sam validate --lint`. Support starts at SAM CLI 1.173.0.
- `quality-gate.manifest.json` references per-service workflow files that do not exist.
- The Java removal of `keyAuthorizations` was reverted on 2026-11-12 (commit `9a0fdd5`), so Java still emits it. This supports OQ-3.1 option (a), pinning library `0.2.0`, but no decision was changed.
- Evidence sources: the three workflows and six reusable workflows, `quality-gate.manifest.json`, `.github/dependabot.yml`, `CODEOWNERS`, `.pre-commit-config.yaml`, `cog.toml`, the DSC `package.json`, `template.yaml`, config files and `sonar-project.properties`, the infra repo `sam-pipelines` README, outputs and the dev and build tfvars entries for `wallet-doc-sign-cert-pipeline`, `npm view` engines for the tooling, and a throwaway local test of `sam validate`, `sam build` and `checkov` (deleted).

### Task 5 re-run after the Vitest decision (D16)

Re-run on request, comparing the library's setup against DSC. Results are in `05-cicd-and-tooling.md` C13 to C15 and section 3:
- Library config read: `vitest.config.ts`, `vitest.config.component.ts`, `eslint.config.js`, `tsconfig.json`, `.prettierignore`, `sonar-project.properties`, `.pre-commit-config.yaml`, `AGENTS.md`, `package.json` and all eight workflows.
- Library CI runs Node 22 (`.nvmrc` 22.22.2) and, for the built package, 22 and 24. Never 26. This resolves the "library CI Node version was not read" point in 3.3 and OQ-3.2: the library has no Node 26 evidence of its own.
- Tested locally (throwaway project, Node 22.23.2, deleted afterwards): Vitest 5.1.2 plus v8 coverage plus the library (published pin, `--no-save` symlink, `--no-save` tarball), `instanceof MdocBuilderError`, an AWS SDK KMS `SignCommand` mock with `aws-sdk-client-mock` 4.1.0 and `aws-sdk-client-mock-vitest` 8.0.0, and `tsc --noEmit` with the library's compiler options on the symlinked library. All passed. A fresh install of the exact older pins `vitest@5.1.1` and `@vitest/coverage-v8@5.1.1` failed with an npm peer-resolution error on npm 10.9.8, and installing 5.1.2 worked.
- Task 3A (`12-local-library-install.md`) re-run: the previously untested Jest/tsc claim is replaced by the Vitest/tsc results above. Task 3 (library interface and mapping) and Task 4 (contract) do not depend on the test runner, so they were not changed.

## Task 6: Infra repo and deployment mechanics

Findings are in `06-infrastructure-and-deployment.md` (I1 to I12 in section 3, unknowns U1 to U12 in section 10). Evidence read: `terraform/stacks/sam-pipelines` (`main.tf`, `variables.tf`, `locals.tf`, `data.tf`, `outputs.tf`, `default.auto.tfvars`, `README.md`), the four `env/<env>/sam-pipelines.tfvars`, `terraform/stacks/base-stacks/terraform.tfvars` and `variables.tf`, the env base-stack tfvars, the CRI `deploy/template.yaml` (mappings, security groups, task role, key policy) and the DSC `template.yaml` (key and bucket policies). Not readable: the pipeline CloudFormation template (private S3 bucket, 403), and anything in a live account.

Main results: the two promotion patterns found in the tfvars (D5 is ambiguous); no existing template in the CRI repo uses a fixed IAM role name; the Lambda and KMS interface endpoints are enabled by one shared `terraform.tfvars` for all environments (repo only); Terraform is applied by hand, not by CI; the doc-sign key policy lists the dev and staging ECS task roles by full ARN, so the Lambda grant needs a new statement in the build account; the Lambda must also be allowed in `staging`, which the DSC template's `Environment` parameter does not allow.

## Task 7: Cross-account access

Design and evidence are in `04-cross-account-access.md`. Evidence read: the CRI `deploy/template.yaml` (`EnvironmentVariables` mapping for key ARN and bucket per environment, `WalletBEECSTaskRole` statements for KMS and S3), the DSC `template.yaml` (bucket policy `AllowWalletBEECSTaskRoleToGetObject`, key policy `EnableAccountRoot` and `AllowWalletBEECSTaskRoleToSign`, both hard-coding the dev and staging ECS task role ARNs under `IsBuild`), and the Java `IssuerSignedFactory`, `ArnUtil` and `CertificateProvider` (certificate path derived from the key ID in the ARN). Result: dev and staging sign cross-account with the build key, build and integration are same-account, and only one new key policy statement in the build account is needed because the Lambda has no S3 access. Nothing was checked in AWS.

Alarms and audits of the current CRI (asked in OQ-7.3): `04-cross-account-access.md` section 10. Evidence: the CRI and document builder templates (alarm resources and their `ActionsEnabled` and `AlarmActions`), the DSC template (no alarms), the infra repo `alarms/` stacks (`sns` exports `alarm-sns-topic-warning` and `alarm-sns-topic-critical`, `chatbot` Slack channels for dev, staging and integration), `base-stacks/terraform.tfvars` (alarm stack and audit hooks enabled) and the Dynatrace dashboard README. The private platform templates (cloudwatch alarm stack, audit hooks) were not readable.

## Task 8: Architecture, testing and failure model

Evidence read for `02-architecture.md` and `07-testing-strategy.md`: the CRI integration workflow (`example-credential-issuer-integration-tests.yml`: matrix of `DigitalVeteranCard` and `org.iso.18013.5.1.mDL` only, no SIMPLE_MDOC), `integration-tests/docker-compose.yml` and `mocks/config/documents.json` (two documents, no SIMPLE_MDOC), `ConfigurationService` (`getEnvOrDefault`, boolean helpers such as `isSigV4Enabled`), the existing Java tests (`CredentialHandlerFactoryTest`, `CredentialServiceTest`, `MdocCredentialBuilderTest`, `ConfigurationServiceTest`, Mockito), the ECS service definition (no `DesiredCount` and no autoscaling, so the default one task), and the test harness (`test/helpers/credential/mdoc/*`: the mdoc validators and schemas are mDL-shaped, e.g. `driving_privileges` in the ISO schema; not run against a simple document).

