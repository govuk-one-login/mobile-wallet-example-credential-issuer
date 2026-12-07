package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import software.amazon.awssdk.core.SdkBytes;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.lambda.LambdaClient;
import software.amazon.awssdk.services.lambda.model.InvocationType;
import software.amazon.awssdk.services.lambda.model.InvokeRequest;
import software.amazon.awssdk.services.lambda.model.InvokeResponse;
import uk.gov.di.mobile.wallet.cri.credential.mdoc.MdocException;

/**
 * Invokes the mdoc issuer Lambda. Exception messages never include the request, the response
 * payload or the credential, because they hold personal data.
 */
public class MdocIssuerLambdaClient {

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Response(String credential, ErrorBody error) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record ErrorBody(String message) {}

    private final LambdaClient lambdaClient;
    private final String functionName;
    private final ObjectMapper mapper = new ObjectMapper();

    public MdocIssuerLambdaClient(LambdaClient lambdaClient, String functionName) {
        this.lambdaClient = lambdaClient;
        this.functionName = functionName;
    }

    public String issue(MdocIssuerRequest request) {
        InvokeResponse invokeResponse = invoke(request);
        if (invokeResponse.functionError() != null) {
            throw new MdocException(
                    "mdoc issuer Lambda failed: " + invokeResponse.functionError(), null);
        }

        Response response = read(invokeResponse.payload());
        if (response.error() != null) {
            throw new MdocException(
                    "mdoc issuer Lambda returned an error: " + response.error().message(), null);
        }
        if (response.credential() == null) {
            throw new MdocException("mdoc issuer Lambda returned no credential", null);
        }
        return response.credential();
    }

    private InvokeResponse invoke(MdocIssuerRequest request) {
        try {
            return lambdaClient.invoke(
                    InvokeRequest.builder()
                            .functionName(functionName)
                            .invocationType(InvocationType.REQUEST_RESPONSE)
                            .payload(SdkBytes.fromByteArray(mapper.writeValueAsBytes(request)))
                            .build());
        } catch (JsonProcessingException exception) {
            throw new MdocException("mdoc issuer request could not be written", exception);
        } catch (SdkException exception) {
            throw new MdocException("mdoc issuer Lambda could not be invoked", exception);
        }
    }

    private Response read(SdkBytes payload) {
        try {
            return mapper.readValue(payload.asByteArray(), Response.class);
        } catch (Exception exception) {
            throw new MdocException("mdoc issuer Lambda response could not be read", null);
        }
    }
}
