/** The error your app throws for a setting or a definition it cannot use. */
export class SchemaError extends Error {
  override name = "SchemaError";

  constructor(
    message: string,
    /** The values that were wrong. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
