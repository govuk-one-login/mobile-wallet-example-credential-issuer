package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import software.amazon.awssdk.core.client.config.ClientOverrideConfiguration;
import software.amazon.awssdk.services.lambda.LambdaClient;
import uk.gov.di.mobile.wallet.cri.services.ConfigurationService;

import java.net.URI;
import java.time.Duration;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MdocIssuerLambdaClientFactoryTest {

    @Mock private ConfigurationService configurationService;

    @ParameterizedTest
    @ValueSource(strings = {"local", "ci"})
    void Should_UseTheLocalEndpoint_When_RunningLocally(String environment) {
        when(configurationService.getEnvironment()).thenReturn(environment);
        when(configurationService.getAwsRegion()).thenReturn("eu-west-2");
        when(configurationService.getLambdaEndpoint()).thenReturn("http://localhost:3001");

        try (LambdaClient client = MdocIssuerLambdaClient.getClient(configurationService)) {
            assertEquals(
                    Optional.of(URI.create("http://localhost:3001")),
                    client.serviceClientConfiguration().endpointOverride());
        }
    }

    @Test
    void Should_UseTheDefaultEndpoint_When_Deployed() {
        when(configurationService.getEnvironment()).thenReturn("dev");
        when(configurationService.getAwsRegion()).thenReturn("eu-west-2");

        try (LambdaClient client = MdocIssuerLambdaClient.getClient(configurationService)) {
            assertEquals(Optional.empty(), client.serviceClientConfiguration().endpointOverride());
        }
    }

    @Test
    void Should_SetAnExplicitTimeoutAndNoRetries() {
        when(configurationService.getEnvironment()).thenReturn("dev");
        when(configurationService.getAwsRegion()).thenReturn("eu-west-2");

        try (LambdaClient client = MdocIssuerLambdaClient.getClient(configurationService)) {
            ClientOverrideConfiguration overrides =
                    client.serviceClientConfiguration().overrideConfiguration();
            assertEquals(Optional.of(Duration.ofSeconds(15)), overrides.apiCallTimeout());
            assertEquals(1, overrides.retryStrategy().orElseThrow().maxAttempts());
        }
    }
}
