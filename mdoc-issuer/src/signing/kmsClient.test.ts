import { describe, expect, it } from "vitest";
import { createKmsClient } from "./kmsClient";

describe("createKmsClient", () => {
  it("uses the endpoint from KMS_ENDPOINT when it is set", async () => {
    const client = createKmsClient({
      KMS_ENDPOINT: "http://host.docker.internal:4559",
    });

    const endpoint = await client.config.endpoint?.();

    expect(endpoint?.hostname).toBe("host.docker.internal");
    expect(endpoint?.port).toBe(4559);
  });

  it("uses the default AWS endpoint when KMS_ENDPOINT is not set", () => {
    const client = createKmsClient({});

    expect(client.config.endpoint).toBeUndefined();
  });

  it("does not retry because the caller owns retries", async () => {
    const client = createKmsClient({});

    expect(await client.config.maxAttempts()).toBe(1);
  });
});
