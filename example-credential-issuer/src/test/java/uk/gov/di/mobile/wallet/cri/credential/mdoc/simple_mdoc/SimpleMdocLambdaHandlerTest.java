package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import uk.gov.di.mobile.wallet.cri.credential.DocumentStoreRecord;
import uk.gov.di.mobile.wallet.cri.credential.StatusListClient;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.MdocException;
import uk.gov.di.mobile.wallet.cri.credential.proof.ProofJwtService;
import uk.gov.di.mobile.wallet.cri.services.certificate.CertificateProvider;
import uk.gov.di.mobile.wallet.cri.services.object_storage.ObjectStoreException;

import java.security.KeyPairGenerator;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SimpleMdocLambdaHandlerTest {

    private static final String KEY_ID = "1291b7bc-3d2c-47f0-a52a-cb6cb0fba6b4";
    private static final String SIGNING_KEY_ARN =
            "arn:aws:kms:eu-west-2:000000000000:key/" + KEY_ID;
    private static final byte[] CERTIFICATE_BYTES = {0x30, 0x01, 0x02};
    private static final StatusListClient.StatusListInformation STATUS_LIST_INFORMATION =
            new StatusListClient.StatusListInformation(7, "https://status-list.example/abc");
    private static final long CREDENTIAL_TTL_SECONDS = 43200L;
    private static final Map<String, Object> DOCUMENT_DATA =
            Map.of("family_name", "Doe", "number_of_fishing_rods", 2);

    @Mock private MdocIssuerLambdaClient lambdaClient;
    @Mock private CertificateProvider certificateProvider;
    @Mock private X509Certificate certificate;
    @Mock private DocumentStoreRecord documentStoreRecord;

    private ECPublicKey devicePublicKey;
    private ProofJwtService.ProofJwtData proofData;
    private SimpleMdocLambdaHandler handler;

    @BeforeEach
    void setUp() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        devicePublicKey = (ECPublicKey) generator.generateKeyPair().getPublic();
        proofData = new ProofJwtService.ProofJwtData("did:key:abc", "nonce", devicePublicKey);
        handler = new SimpleMdocLambdaHandler(lambdaClient, certificateProvider, SIGNING_KEY_ARN);
    }

    private void givenADocumentAndCertificate() throws Exception {
        when(documentStoreRecord.getData()).thenReturn(DOCUMENT_DATA);
        when(documentStoreRecord.getCredentialTtlSeconds()).thenReturn(CREDENTIAL_TTL_SECONDS);
        when(certificateProvider.getSigningCertificate(KEY_ID)).thenReturn(certificate);
        when(certificate.getEncoded()).thenReturn(CERTIFICATE_BYTES);
    }

    @Test
    void Should_SendTheRawDocumentAndBuildContextToTheLambda() throws Exception {
        givenADocumentAndCertificate();
        when(lambdaClient.issue(any(MdocIssuerRequest.class))).thenReturn("credential");

        handler.buildCredential(
                documentStoreRecord, proofData, Optional.of(STATUS_LIST_INFORMATION));

        ArgumentCaptor<MdocIssuerRequest> captor = ArgumentCaptor.forClass(MdocIssuerRequest.class);
        verify(lambdaClient).issue(captor.capture());
        assertEquals(
                new MdocIssuerRequest(
                        DOCUMENT_DATA,
                        new MdocIssuerRequest.Context(
                                "uk.gov.account.wallet-onboarding.example-credential-issuer.simplemdoc.1",
                                Base64.getEncoder().encodeToString(devicePublicKey.getEncoded()),
                                Base64.getEncoder().encodeToString(CERTIFICATE_BYTES),
                                SIGNING_KEY_ARN,
                                new MdocIssuerRequest.StatusList(
                                        7, "https://status-list.example/abc"),
                                CREDENTIAL_TTL_SECONDS)),
                captor.getValue());
    }

    @Test
    void Should_ReturnTheCredentialFromTheLambda() throws Exception {
        givenADocumentAndCertificate();
        when(lambdaClient.issue(any(MdocIssuerRequest.class))).thenReturn("credential");

        assertEquals(
                "credential",
                handler.buildCredential(
                        documentStoreRecord, proofData, Optional.of(STATUS_LIST_INFORMATION)));
    }

    @Test
    void Should_ThrowNoSuchElementException_When_StatusListInformationIsEmpty() {
        Optional<StatusListClient.StatusListInformation> noStatusList = Optional.empty();

        assertThrows(
                NoSuchElementException.class,
                () -> handler.buildCredential(documentStoreRecord, proofData, noStatusList));
        verifyNoInteractions(lambdaClient);
    }

    @Test
    void Should_PropagateObjectStoreException_When_TheCertificateCannotBeRead() throws Exception {
        ObjectStoreException objectStoreException =
                new ObjectStoreException("not found", new RuntimeException());
        when(certificateProvider.getSigningCertificate(KEY_ID)).thenThrow(objectStoreException);
        Optional<StatusListClient.StatusListInformation> statusList =
                Optional.of(STATUS_LIST_INFORMATION);

        ObjectStoreException thrown =
                assertThrows(
                        ObjectStoreException.class,
                        () -> handler.buildCredential(documentStoreRecord, proofData, statusList));
        assertSame(objectStoreException, thrown);
        verifyNoInteractions(lambdaClient);
    }

    @Test
    void Should_PropagateCertificateException_When_TheCertificateCannotBeEncoded()
            throws Exception {
        when(certificateProvider.getSigningCertificate(KEY_ID)).thenReturn(certificate);
        CertificateEncodingException encodingException = new CertificateEncodingException("bad");
        when(certificate.getEncoded()).thenThrow(encodingException);
        Optional<StatusListClient.StatusListInformation> statusList =
                Optional.of(STATUS_LIST_INFORMATION);

        CertificateEncodingException thrown =
                assertThrows(
                        CertificateEncodingException.class,
                        () -> handler.buildCredential(documentStoreRecord, proofData, statusList));
        assertSame(encodingException, thrown);
    }

    @Test
    void Should_PropagateMdocException_When_TheLambdaCallFails() throws Exception {
        givenADocumentAndCertificate();
        MdocException mdocException = new MdocException("failed", new RuntimeException());
        when(lambdaClient.issue(any(MdocIssuerRequest.class))).thenThrow(mdocException);
        Optional<StatusListClient.StatusListInformation> statusList =
                Optional.of(STATUS_LIST_INFORMATION);

        MdocException thrown =
                assertThrows(
                        MdocException.class,
                        () -> handler.buildCredential(documentStoreRecord, proofData, statusList));
        assertSame(mdocException, thrown);
    }
}
