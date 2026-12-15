/** Accepts a bare credential or the JSON the Lambda returns. */
export function extractCredential(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) {
    return trimmed;
  }
  const response = JSON.parse(trimmed) as { credential?: unknown };
  if (typeof response.credential !== "string") {
    throw new Error(`response has no credential: ${trimmed}`);
  }
  return response.credential;
}
