package uk.gov.di.mobile.wallet.cri;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.io.Resources;
import io.dropwizard.client.JerseyClientBuilder;
import io.dropwizard.core.setup.Environment;
import jakarta.ws.rs.client.Client;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.http.auth.aws.signer.AwsV4HttpSigner;
import uk.gov.di.mobile.wallet.cri.annotations.ExcludeFromGeneratedCoverageReport;
import uk.gov.di.mobile.wallet.cri.credential.CredentialHandlerFactory;
import uk.gov.di.mobile.wallet.cri.credential.CredentialService;
import uk.gov.di.mobile.wallet.cri.credential.CredentialType;
import uk.gov.di.mobile.wallet.cri.credential.DocumentStoreClient;
import uk.gov.di.mobile.wallet.cri.credential.SigV4RequestFilter;
import uk.gov.di.mobile.wallet.cri.credential.StatusListClient;
import uk.gov.di.mobile.wallet.cri.credential.StatusListRequestTokenBuilder;
import uk.gov.di.mobile.wallet.cri.credential.jwt.CredentialBuilder;
import uk.gov.di.mobile.wallet.cri.credential.jwt.basic_check_credential.BasicCheckCredentialSubject;
import uk.gov.di.mobile.wallet.cri.credential.jwt.digital_veteran_card.VeteranCardCredentialSubject;
import uk.gov.di.mobile.wallet.cri.credential.jwt.social_security_credential.SocialSecurityCredentialSubject;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.DigestIDGenerator;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.IssuerSignedFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.IssuerSignedItemFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.MdocCredentialBuilder;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.MobileSecurityObjectFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.NamespacesFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.ValidityInfoFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.ValueDigestsFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.cbor.CBOREncoder;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.cbor.JacksonCBOREncoderProvider;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.cose.COSEKeyFactory;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.cose.COSESigner;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.mobile_driving_licence.DrivingLicenceDocument;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc.MdocIssuerLambdaClient;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc.SimpleDocument;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc.SimpleMdocLambdaHandler;
import uk.gov.di.mobile.wallet.cri.credential.proof.ProofJwtService;
import uk.gov.di.mobile.wallet.cri.credential.util.CredentialExpiryCalculator;
import uk.gov.di.mobile.wallet.cri.credential_offer.CredentialOfferService;
import uk.gov.di.mobile.wallet.cri.credential_offer.PreAuthorizedCodeBuilder;
import uk.gov.di.mobile.wallet.cri.did_document.DidDocumentService;
import uk.gov.di.mobile.wallet.cri.iacas.IacasService;
import uk.gov.di.mobile.wallet.cri.metadata.MetadataBuilder;
import uk.gov.di.mobile.wallet.cri.notification.NotificationService;
import uk.gov.di.mobile.wallet.cri.revoke.RevokeService;
import uk.gov.di.mobile.wallet.cri.services.ConfigurationService;
import uk.gov.di.mobile.wallet.cri.services.JwksService;
import uk.gov.di.mobile.wallet.cri.services.authentication.AccessTokenService;
import uk.gov.di.mobile.wallet.cri.services.certificate.CertificateProvider;
import uk.gov.di.mobile.wallet.cri.services.data_storage.DynamoDbService;
import uk.gov.di.mobile.wallet.cri.services.object_storage.S3Service;
import uk.gov.di.mobile.wallet.cri.services.signing.KmsService;

import java.io.IOException;
import java.net.URL;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Factory for creating and wiring all application services.
 *
 * <p>Example usage: {@code Services services = ServicesFactory.create(configService, environment);}
 */
@ExcludeFromGeneratedCoverageReport
public class ServicesFactory {

    private ServicesFactory() {
        // Should never be instantiated
    }

    /**
     * Creates and configures all application services.
     *
     * @param configurationService The application's configuration.
     * @param environment The application's environment.
     * @return A {@link Services} instance containing all initialized services.
     */
    public static Services create(
            ConfigurationService configurationService, Environment environment) {

        KmsService kmsService = new KmsService(KmsService.getClient(configurationService));
        PreAuthorizedCodeBuilder preAuthorizedCodeBuilder =
                new PreAuthorizedCodeBuilder(configurationService, kmsService);

        CredentialOfferService credentialOfferService =
                new CredentialOfferService(configurationService, preAuthorizedCodeBuilder);

        DynamoDbService dynamoDbService =
                new DynamoDbService(
                        DynamoDbService.getClient(configurationService),
                        configurationService.getCredentialOfferCacheTableName(),
                        configurationService.getCredentialStoreTableName());

        MetadataBuilder metadataBuilder = new MetadataBuilder();

        Client httpClient =
                new JerseyClientBuilder(environment)
                        .using(configurationService.getHttpClient())
                        .build("example-cri");

        JwksService jwksService = new JwksService(configurationService, kmsService);

        Set<String> supportedCredentialConfigurationIds = loadSupportedCredentialConfigurationIds();

        AccessTokenService accessTokenService =
                new AccessTokenService(
                        jwksService, configurationService, supportedCredentialConfigurationIds);
        ProofJwtService proofJwtService = new ProofJwtService(configurationService);

        CBOREncoder cborEncoder =
                new CBOREncoder(JacksonCBOREncoderProvider.configuredCBORMapper());
        IssuerSignedItemFactory issuerSignedItemFactory =
                new IssuerSignedItemFactory(new DigestIDGenerator());
        ValueDigestsFactory valueDigestsFactory = new ValueDigestsFactory(cborEncoder, "SHA-256");
        ValidityInfoFactory validityInfoFactory = new ValidityInfoFactory();
        COSEKeyFactory coseKeyFactory = new COSEKeyFactory();
        MobileSecurityObjectFactory mobileSecurityObjectFactory =
                new MobileSecurityObjectFactory(
                        valueDigestsFactory, validityInfoFactory, coseKeyFactory);
        COSESigner coseSigner =
                new COSESigner(
                        cborEncoder, kmsService, configurationService.getDocumentSigningKey1Arn());
        S3Service s3Service = new S3Service(S3Service.getClient(configurationService));
        CertificateProvider certificateProvider =
                new CertificateProvider(
                        s3Service, configurationService.getCertificatesBucketName());
        IssuerSignedFactory issuerSignedFactory =
                new IssuerSignedFactory(
                        mobileSecurityObjectFactory,
                        cborEncoder,
                        coseSigner,
                        certificateProvider,
                        configurationService.getDocumentSigningKey1Arn());

        DocumentStoreClient documentStoreClient =
                new DocumentStoreClient(configurationService, httpClient);

        CredentialBuilder<BasicCheckCredentialSubject> basicCheckCredentialBuilder =
                new CredentialBuilder<>(configurationService, kmsService);
        CredentialBuilder<SocialSecurityCredentialSubject> socialSecurityCredentialBuilder =
                new CredentialBuilder<>(configurationService, kmsService);
        CredentialBuilder<VeteranCardCredentialSubject> digitalVeteranCardCredentialBuilder =
                new CredentialBuilder<>(configurationService, kmsService);

        NamespacesFactory<DrivingLicenceDocument> drivingLicenceNamespacesFactory =
                new NamespacesFactory<>(issuerSignedItemFactory);
        MdocCredentialBuilder<DrivingLicenceDocument> drivingLicenceMdocCredentialBuilder =
                new MdocCredentialBuilder<>(
                        cborEncoder,
                        drivingLicenceNamespacesFactory,
                        issuerSignedFactory,
                        CredentialType.MOBILE_DRIVING_LICENCE.getType());

        NamespacesFactory<SimpleDocument> simpleMdocNamespacesFactory =
                new NamespacesFactory<>(issuerSignedItemFactory);
        MdocCredentialBuilder<SimpleDocument> simpleDocumentMdocBuilder =
                new MdocCredentialBuilder<>(
                        cborEncoder,
                        simpleMdocNamespacesFactory,
                        issuerSignedFactory,
                        CredentialType.SIMPLE_MDOC.getType());

        Optional<SimpleMdocLambdaHandler> simpleMdocLambdaHandler =
                configurationService.isMdocIssuerLambdaEnabled()
                        ? Optional.of(
                                new SimpleMdocLambdaHandler(
                                        new MdocIssuerLambdaClient(
                                                MdocIssuerLambdaClient.getClient(
                                                        configurationService),
                                                configurationService
                                                        .getMdocIssuerLambdaFunctionName()),
                                        certificateProvider,
                                        configurationService.getDocumentSigningKey1Arn()))
                        : Optional.empty();

        CredentialHandlerFactory credentialHandlerFactory =
                new CredentialHandlerFactory(
                        basicCheckCredentialBuilder,
                        socialSecurityCredentialBuilder,
                        digitalVeteranCardCredentialBuilder,
                        drivingLicenceMdocCredentialBuilder,
                        simpleDocumentMdocBuilder,
                        simpleMdocLambdaHandler);

        StatusListRequestTokenBuilder statusListRequestTokenBuilder =
                new StatusListRequestTokenBuilder(configurationService, kmsService);

        boolean sigV4Enabled = configurationService.isSigV4Enabled();
        Client statusListHttpClient =
                new JerseyClientBuilder(environment)
                        .using(configurationService.getHttpClient())
                        .build("status-list-client");
        statusListHttpClient.register(
                new SigV4RequestFilter(
                        AwsV4HttpSigner.create(),
                        DefaultCredentialsProvider.builder().build(),
                        sigV4Enabled,
                        configurationService.getAwsRegion()));

        StatusListClient statusListClient =
                new StatusListClient(
                        configurationService, statusListHttpClient, statusListRequestTokenBuilder);

        CredentialService credentialService =
                new CredentialService(
                        dynamoDbService,
                        accessTokenService,
                        proofJwtService,
                        documentStoreClient,
                        credentialHandlerFactory,
                        new CredentialExpiryCalculator(),
                        statusListClient);

        DidDocumentService didDocumentService =
                new DidDocumentService(configurationService, kmsService);

        NotificationService notificationService =
                new NotificationService(dynamoDbService, accessTokenService);

        IacasService iacasService =
                new IacasService(
                        certificateProvider, configurationService.getCertificateAuthorityArn());

        RevokeService revokeService = new RevokeService(dynamoDbService, statusListClient);

        return new Services.Builder()
                .kmsService(kmsService)
                .dynamoDbService(dynamoDbService)
                .preAuthorizedCodeBuilder(preAuthorizedCodeBuilder)
                .credentialOfferService(credentialOfferService)
                .metadataBuilder(metadataBuilder)
                .credentialService(credentialService)
                .didDocumentService(didDocumentService)
                .jwksService(jwksService)
                .notificationService(notificationService)
                .iacasService(iacasService)
                .revokeService(revokeService)
                .build();
    }

    private static Set<String> loadSupportedCredentialConfigurationIds() {
        try {
            URL resource = Resources.getResource("credential_configurations_supported.json");
            Map<String, Object> map =
                    new ObjectMapper().readValue(resource.openStream(), new TypeReference<>() {});
            return map.keySet();
        } catch (IOException e) {
            throw new IllegalStateException(
                    "Failed to load credential_configurations_supported.json", e);
        }
    }
}
