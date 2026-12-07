const STANDARD_BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function decodeBase64(value: string): Uint8Array | undefined {
  if (!STANDARD_BASE64.test(value)) {
    return undefined;
  }
  return new Uint8Array(Buffer.from(value, "base64"));
}
