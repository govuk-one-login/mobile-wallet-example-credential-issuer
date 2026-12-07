import { KMSClient } from "@aws-sdk/client-kms";

export function createKmsClient(env: NodeJS.ProcessEnv): KMSClient {
  const endpoint = env["KMS_ENDPOINT"];
  return new KMSClient({
    maxAttempts: 1,
    ...(endpoint === undefined ? {} : { endpoint }),
  });
}
