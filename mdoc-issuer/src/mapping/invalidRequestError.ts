import type { ValidationError } from "@govuk-one-login/mobile-wallet-mdoc-builder";

export class InvalidRequestError extends Error {
  readonly violations: readonly ValidationError[];

  constructor(violations: readonly ValidationError[]) {
    super("Request validation failed");
    this.name = "InvalidRequestError";
    this.violations = violations;
  }
}
