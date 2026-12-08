/**
 * Checks the `idleText` option of `securityUi()` and `mountSecurityUi()`
 * ({@link SecurityIdleText}). No runtime import: the mount, in the browser,
 * runs it too, with its own error.
 */
import type { SecurityIdleText } from "./browser/config";

/** Each key's longest string. */
const MAX_LENGTH: Readonly<Record<keyof SecurityIdleText, number>> = {
  signedOut: 400,
  coveredTitle: 120,
  warningTitle: 120,
  lockTitle: 120,
};

/** The placeholders each key may use. */
const PLACEHOLDERS: Readonly<
  Record<keyof SecurityIdleText, readonly string[]>
> = {
  signedOut: ["app", "duration"],
  coveredTitle: ["app"],
  warningTitle: ["app"],
  lockTitle: ["app"],
};

/**
 * The option checked: an object of the known keys, each a string with
 * something besides spaces, within its length, using only its placeholders.
 * `undefined` gives `{}`.
 *
 * @param fail Makes the error thrown (the UI's own): a message and the details.
 */
export function resolveIdleText(
  input: unknown,
  fail: (message: string, details: Record<string, unknown>) => Error,
): SecurityIdleText {
  if (input === undefined) return {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw fail("idleText must be an object", { idleText: input });
  }
  const text: SecurityIdleText = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(MAX_LENGTH, key)) {
      throw fail(
        `idleText.${key} is not an option: use ${Object.keys(MAX_LENGTH).join(", ")}`,
        { key },
      );
    }
    const name = key as keyof SecurityIdleText;
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw fail(`idleText.${name} must be a non-empty string`, {
        [name]: value,
      });
    }
    if (value.length > MAX_LENGTH[name]) {
      throw fail(
        `idleText.${name} must be at most ${MAX_LENGTH[name]} characters`,
        { length: value.length },
      );
    }
    for (const [, placeholder] of value.matchAll(/\{([^{}]*)\}/g)) {
      if (!PLACEHOLDERS[name].includes(placeholder!)) {
        throw fail(
          `idleText.${name} has an unknown placeholder {${placeholder}}: it may use ${PLACEHOLDERS[name].map((each) => `{${each}}`).join(" and ")}`,
          { placeholder },
        );
      }
    }
    text[name] = value;
  }
  return text;
}
