package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.services.lambda.LambdaClient;
import software.amazon.awssdk.services.lambda.model.InvocationType;
import software.amazon.awssdk.services.lambda.model.InvokeRequest;
import software.amazon.awssdk.services.lambda.model.InvokeResponse;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.MdocException;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MdocIssuerLambdaClientTest {

    private static final String FUNCTION_NAME = "mdoc-issuer-dev";
    private static final String CREDENTIAL = "o2ZuYW1lU3BhY2Vz";
    private static final String SENTINEL = "SENTINEL-value-that-must-not-be-logged";
    private static final MdocIssuerRequest REQUEST =
            new MdocIssuerRequest(
                    Map.of("family_name", SENTINEL),
                    new MdocIssuerRequest.Context(
                            "doc-type",
                            "ZGV2aWNlS2V5",
                            "Y2VydGlmaWNhdGU=",
                            "arn:aws:kms:eu-west-2:000000000000:key/key-id",
                            new MdocIssuerRequest.StatusList(3, "https://status-list.example/abc"),
                            43200L));

    @Mock private LambdaClient lambdaClient;

    private MdocIssuerLambdaClient client;

    @BeforeEach
    void setUp() {
        client = new MdocIssuerLambdaClient(lambdaClient, FUNCTION_NAME);
    }

    private void respondWith(String payload) {
        when(lambdaClient.invoke(any(InvokeRequest.class)))
                .thenReturn(
                        InvokeResponse.builder()
                                .statusCode(200)
                                .payload(SdkBytes.fromUtf8String(payload))
                                .build());
    }

    @Test
    void Should_InvokeTheFunctionSynchronouslyWithTheRequestAsJson() throws Exception {
        respondWith("{\"credential\":\"" + CREDENTIAL + "\"}");

        client.issue(REQUEST);

        ArgumentCaptor<InvokeRequest> captor = ArgumentCaptor.forClass(InvokeRequest.class);
        verify(lambdaClient).invoke(captor.capture());
        InvokeRequest invokeRequest = captor.getValue();
        assertEquals(FUNCTION_NAME, invokeRequest.functionName());
        assertEquals(InvocationType.REQUEST_RESPONSE, invokeRequest.invocationType());
        assertEquals(
                new ObjectMapper()
                        .readTree(
                                """
                                {
                                  "document": { "family_name": "%s" },
                                  "context": {
                                    "docType": "doc-type",
                                    "deviceKey": "ZGV2aWNlS2V5",
                                    "signingCertificate": "Y2VydGlmaWNhdGU=",
                                    "signingKeyArn": "arn:aws:kms:eu-west-2:000000000000:key/key-id",
                                    "statusList": { "idx": 3, "uri": "https://status-list.example/abc" },
                                    "credentialTtlSeconds": 43200
                                  }
                                }
                                """
                                        .formatted(SENTINEL)),
                new ObjectMapper().readTree(invokeRequest.payload().asUtf8String()));
    }

    @Test
    void Should_ReturnTheCredential_When_TheFunctionReturnsOne() {
        respondWith("{\"credential\":\"" + CREDENTIAL + "\"}");

        assertEquals(CREDENTIAL, client.issue(REQUEST));
    }

    @Test
    void Should_ThrowMdocException_When_TheFunctionReturnsAnError() {
        respondWith(
                "{\"error\":{\"message\":\"document.birth_date must be a real date in dd-MM-yyyy format\","
                        + "\"violations\":[{\"field\":\"x\",\"message\":\"y\"}]}}");

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals(
                "mdoc issuer Lambda returned an error: document.birth_date must be a real date in dd-MM-yyyy format",
                exception.getMessage());
    }

    @Test
    void Should_ThrowMdocException_When_TheFunctionFails() {
        when(lambdaClient.invoke(any(InvokeRequest.class)))
                .thenReturn(
                        InvokeResponse.builder()
                                .statusCode(200)
                                .functionError("Unhandled")
                                .payload(
                                        SdkBytes.fromUtf8String(
                                                "{\"errorMessage\":\"" + SENTINEL + "\"}"))
                                .build());

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals("mdoc issuer Lambda failed: Unhandled", exception.getMessage());
        assertFalse(exception.getMessage().contains(SENTINEL));
    }

    @Test
    void Should_ThrowMdocException_When_TheResponseIsNotJson() {
        respondWith("not json " + SENTINEL);

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals("mdoc issuer Lambda response could not be read", exception.getMessage());
        assertFalse(exception.getMessage().contains(SENTINEL));
    }

    @Test
    void Should_ThrowMdocException_When_TheResponseHasNoCredentialOrError() {
        respondWith("{}");

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals("mdoc issuer Lambda returned no credential", exception.getMessage());
    }

    @Test
    void Should_ThrowMdocException_When_TheErrorHasNoMessage() {
        respondWith("{\"error\":{}}");

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals("mdoc issuer Lambda returned an error: null", exception.getMessage());
    }

    @Test
    void Should_ThrowMdocException_When_TheInvokeCallFails() {
        SdkClientException sdkException = SdkClientException.create("timed out");
        when(lambdaClient.invoke(any(InvokeRequest.class))).thenThrow(sdkException);

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertEquals("mdoc issuer Lambda could not be invoked", exception.getMessage());
        assertSame(sdkException, exception.getCause());
    }

    @Test
    void Should_NotIncludeTheRequestInAnyErrorMessage() {
        respondWith("{\"error\":{\"message\":\"Credential could not be built\"}}");

        MdocException exception = assertThrows(MdocException.class, () -> client.issue(REQUEST));

        assertFalse(exception.getMessage().contains(SENTINEL));
    }
}
