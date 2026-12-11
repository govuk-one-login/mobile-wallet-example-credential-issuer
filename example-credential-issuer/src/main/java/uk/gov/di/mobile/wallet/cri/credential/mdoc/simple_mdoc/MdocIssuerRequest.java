package uk.gov.di.mobile.wallet.cri.credential.mdoc.simple_mdoc;

import java.util.Map;

/**
 * Request sent to the mdoc issuer Lambda. The document is the raw document store data; the Lambda
 * owns all mdoc mapping.
 */
public record MdocIssuerRequest(Map<String, Object> document, Context context) {

    public record Context(
            String docType,
            String deviceKey,
            String signingCertificate,
            String signingKeyArn,
            StatusList statusList,
            long credentialTtlSeconds) {}

    public record StatusList(Integer idx, String uri) {}
}
