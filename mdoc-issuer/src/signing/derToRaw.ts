const COMPONENT_LENGTH = 32;
const SEQUENCE_TAG = 0x30;
const INTEGER_TAG = 0x02;

function invalidSignature(): Error {
  return new Error("Invalid DER encoded ECDSA signature");
}

function readInteger(
  der: Uint8Array,
  offset: number,
): { value: Uint8Array; next: number } {
  const length = der[offset + 1];
  if (der[offset] !== INTEGER_TAG || length === undefined) {
    throw invalidSignature();
  }
  const next = offset + 2 + length;
  if (next > der.length) {
    throw invalidSignature();
  }
  return { value: der.subarray(offset + 2, next), next };
}

function toFixedLength(integer: Uint8Array): Uint8Array {
  const significant =
    integer.length === COMPONENT_LENGTH + 1 && integer[0] === 0
      ? integer.subarray(1)
      : integer;
  if (significant.length > COMPONENT_LENGTH) {
    throw invalidSignature();
  }
  const fixed = new Uint8Array(COMPONENT_LENGTH);
  fixed.set(significant, COMPONENT_LENGTH - significant.length);
  return fixed;
}

export function derToRaw(der: Uint8Array): Uint8Array {
  if (der[0] !== SEQUENCE_TAG || der[1] !== der.length - 2) {
    throw invalidSignature();
  }
  const r = readInteger(der, 2);
  const s = readInteger(der, r.next);
  if (s.next !== der.length) {
    throw invalidSignature();
  }

  const raw = new Uint8Array(COMPONENT_LENGTH * 2);
  raw.set(toFixedLength(r.value), 0);
  raw.set(toFixedLength(s.value), COMPONENT_LENGTH);
  return raw;
}
