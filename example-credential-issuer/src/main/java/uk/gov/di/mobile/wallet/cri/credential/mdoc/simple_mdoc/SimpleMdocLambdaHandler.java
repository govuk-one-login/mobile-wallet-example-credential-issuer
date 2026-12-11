package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import uk.gov.di.mobile.wallet.cri.credential.CredentialHandler;
import uk.gov.di.mobile.wallet.cri.credential.CredentialType;
import uk.gov.di.mobile.wallet.cri.credential.DocumentStoreRecord;
import uk.gov.di.mobile.wallet.cri.credential.StatusListClient;
import uk.gov.di.mobile.wallet.cri.credential.proof.ProofJwtService;
import uk.gov.di.mobile.wallet.cri.services.certificate.CertificateProvider;
import uk.gov.di.mobile.wallet.cri.services.object_storage.ObjectStoreException;
import uk.gov.di.mobile.wallet.cri.util.ArnUtil;

import java.security.cert.CertificateException;
import java.util.Base64;
import java.util.Optional;

/** Builds SIMPLE_MDOC credentials by calling the mdoc issuer Lambda. */
public class SimpleMdocLambdaHandler implements CredentialHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(SimpleMdocLambdaHandler.class);

    private final MdocIssuerLambdaClient lambdaClient;
    private final CertificateProvider certificateProvider;
    private final String signingKeyArn;

    public SimpleMdocLambdaHandler(
            MdocIssuerLambdaClient lambdaClient,
            CertificateProvider certificateProvider,
            String signingKeyArn) {
        this.lambdaClient = lambdaClient;
        this.certificateProvider = certificateProvider;
        this.signingKeyArn = signingKeyArn;
    }

    @Override
    public String buildCredential(
            DocumentStoreRecord documentStoreRecord,
            ProofJwtService.ProofJwtData proofData,
            Optional<StatusListClient.StatusListInformation> statusListInformation)
            throws ObjectStoreException, CertificateException {
        StatusListClient.StatusListInformation statusList = statusListInformation.orElseThrow();
        byte[] certificate =
                certificateProvider
                        .getSigningCertificate(ArnUtil.extractKeyId(signingKeyArn))
                        .getEncoded();

        MdocIssuerRequest request =
                new MdocIssuerRequest(
                        documentStoreRecord.getData(),
                        new MdocIssuerRequest.Context(
                                CredentialType.SIMPLE_MDOC.getType(),
                                base64(proofData.publicKey().getEncoded()),
                                base64(certificate),
                                signingKeyArn,
                                new MdocIssuerRequest.StatusList(
                                        statusList.idx(), statusList.uri()),
                                documentStoreRecord.getCredentialTtlSeconds()));

        LOGGER.info(
                "Invoking mdoc issuer Lambda - itemId: {}, documentNumber: {}, docType: {}",
                documentStoreRecord.getItemId(),
                documentStoreRecord.getDocumentId(),
                CredentialType.SIMPLE_MDOC.getType());
        return lambdaClient.issue(request);
    }

    private static String base64(byte[] bytes) {
        return Base64.getEncoder().encodeToString(bytes);
    }
}
