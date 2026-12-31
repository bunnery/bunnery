/**
 * The mark `authFields()` leaves on each better-auth field entry it makes:
 * the field's description, under a registered symbol better-auth ignores,
 * so `describeAuth()` finds a declared field's label, placeholder and rules
 * without being told.
 */
import type { AuthUiField } from "./types";

/** The symbol a declared field's description sits under. */
export const AUTH_FIELD_MARKER: unique symbol =
  Symbol.for("bunnery.auth.field");

/** A field entry `authFields()` made: better-auth's entry plus its description. */
export interface MarkedField {
  /** The field as the sign-in pages show and check it. */
  readonly [AUTH_FIELD_MARKER]?: AuthUiField;
}

/** The description `authFields()` left on `entry`, or `undefined` for a field declared the plain way. */
export function markedDescription<TEntry>(
  entry: TEntry,
): AuthUiField | undefined {
  if (
    typeof entry !== "object" ||
    entry === null ||
    !(AUTH_FIELD_MARKER in entry)
  ) {
    return undefined;
  }
  const found = entry[AUTH_FIELD_MARKER];
  return isDescription(found) ? found : undefined;
}

/**
 * Whether `value`, found under the marker, is a field's description: an
 * object, which only `authFields()` puts there.
 */
function isDescription(value: unknown): value is AuthUiField {
  return typeof value === "object" && value !== null;
}
