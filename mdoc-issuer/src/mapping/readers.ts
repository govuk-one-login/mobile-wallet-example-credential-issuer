import type { ValidationError } from "@govuk-one-login/mobile-wallet-mdoc-builder";
import { decodeBase64 } from "./base64";
import { parseDdMmYyyy } from "./dates";

export type Source = Record<string, unknown>;

function fieldPath(scope: string, key: string): string {
  return scope === "" ? key : `${scope}.${key}`;
}

function reject(
  violations: ValidationError[],
  scope: string,
  key: string,
  message: string,
): void {
  violations.push({ field: fieldPath(scope, key), message });
}

export function asRecord(value: unknown): Source | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Source)
    : undefined;
}

export function readRecord(
  source: Source,
  key: string,
  scope: string,
  violations: ValidationError[],
): Source | undefined {
  const record = asRecord(source[key]);
  if (record === undefined) {
    reject(violations, scope, key, "must be an object");
  }
  return record;
}

// The readers below return a placeholder when a value is invalid. The caller
// throws once all fields are read, so a placeholder never leaves the mapping.

export function readString(
  source: Source,
  key: string,
  scope: string,
  violations: ValidationError[],
): string {
  const value = source[key];
  if (typeof value === "string") {
    return value;
  }
  reject(violations, scope, key, "must be a string");
  return "";
}

export function readInteger(
  source: Source,
  key: string,
  scope: string,
  violations: ValidationError[],
  min: number,
  max: number,
): number {
  const value = source[key];
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  ) {
    return value;
  }
  reject(
    violations,
    scope,
    key,
    `must be an integer between ${String(min)} and ${String(max)}`,
  );
  return min;
}

export function readBase64(
  source: Source,
  key: string,
  scope: string,
  violations: ValidationError[],
): Uint8Array {
  const value = source[key];
  const bytes = typeof value === "string" ? decodeBase64(value) : undefined;
  if (bytes !== undefined) {
    return bytes;
  }
  reject(violations, scope, key, "must be a base64 encoded value");
  return new Uint8Array();
}

export function readDate(
  source: Source,
  key: string,
  scope: string,
  violations: ValidationError[],
): Date {
  const value = source[key];
  const date = typeof value === "string" ? parseDdMmYyyy(value) : undefined;
  if (date !== undefined) {
    return date;
  }
  reject(violations, scope, key, "must be a real date in dd-MM-yyyy format");
  return new Date(0);
}
