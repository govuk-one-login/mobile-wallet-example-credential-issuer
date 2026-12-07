import { afterEach, describe, expect, it, vi } from "vitest";
import { handler } from "./index";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handler", () => {
  it("is wired to reject a request that is not an object", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await handler(null);

    expect(response).toStrictEqual({
      error: { message: "request must be an object" },
    });
  });
});
