/**
 * The idle timeout's wording (the `idleText` option of `securityUi()`,
 * `mountSecurityUi()` and `mountIdleTimeout()`) and its check. Browser-safe:
 * a type and a pure function, no runtime import, nothing done at load; each
 * UI passes its own error factory.
 */

/**
 * Wording of the idle timeout's screens (the `idleText` option). Each string
 * replaces one default; a key left out keeps it. Two placeholders are
 * filled in: `{app}`, the UI's name (its `title`, or the idle mount's
 * `appName`), in every string, and `{duration}`, the timeout in words
 * ("15 minutes"), in `signedOut` only.
 */
export interface UiIdleText {
  /**
   * The signed-out screen's sentence, after a sign-out for inactivity (one
   * the person chose keeps its own). `{duration}` reads "a while" when the
   * page has not yet seen the timeout. Default "{app} signed you out after
   * {duration} without activity. Sign in again to carry on." At most 400
   * characters.
   */
  signedOut?: string;
  /** The browser tab's title while the page is covered. Default "{app} is locked". At most 120 characters. */
  coveredTitle?: string;
  /** The warning popup's heading. Default "{app} is checking that you are still there". At most 120 characters. */
  warningTitle?: string;
  /** The lock screen's heading. Default "{app} is locked". At most 120 characters. */
  lockTitle?: string;
}

/** Each key's longest string. */
const MAX_LENGTH: Readonly<Record<keyof UiIdleText, number>> = {
  signedOut: 400,
  coveredTitle: 120,
  warningTitle: 120,
  lockTitle: 120,
};

/** The placeholders each key may use. */
const PLACEHOLDERS: Readonly<Record<keyof UiIdleText, readonly string[]>> = {
  signedOut: ["app", "duration"],
  coveredTitle: ["app"],
  warningTitle: ["app"],
  lockTitle: ["app"],
};

/**
 * The option checked: an object of the known keys, each a string with
 * something besides spaces, within its length, using only its placeholders.
 * `undefined` gives `{}`. Each key is a shorthand for the message
 * `kit.idle.<key>` of the language shown, so a key also given in `messages`
 * (for any locale) is refused, naming the two.
 *
 * @param fail Makes the error thrown (the UI's own): a message and the details.
 * @param messages The UI's `messages` option, as given (checked on its own elsewhere).
 */
export function resolveIdleText(
  input: unknown,
  fail: (message: string, details: Record<string, unknown>) => Error,
  messages?: unknown,
): UiIdleText {
  if (input === undefined) return {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw fail("idleText must be an object", { idleText: input });
  }
  const text: UiIdleText = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(MAX_LENGTH, key)) {
      throw fail(
        `idleText.${key} is not an option: use ${Object.keys(MAX_LENGTH).join(", ")}`,
        { key },
      );
    }
    const name = key as keyof UiIdleText;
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
    const both = localeSetting(messages, `kit.idle.${name}`);
    if (both !== undefined) {
      throw fail(
        `idleText.${name} and messages[${JSON.stringify(both)}]["kit.idle.${name}"] are both set: keep one (idleText is deprecated; messages takes the sentence per language)`,
        { key: name, locale: both },
      );
    }
    text[name] = value;
  }
  return text;
}

/** The first locale of `messages` that sets `key`, if any; `messages` of any shape. */
function localeSetting(messages: unknown, key: string): string | undefined {
  if (typeof messages !== "object" || messages === null) return undefined;
  for (const [locale, entries] of Object.entries(messages)) {
    if (
      typeof entries === "object" &&
      entries !== null &&
      Object.hasOwn(entries, key) &&
      (entries as Record<string, unknown>)[key] !== undefined
    ) {
      return locale;
    }
  }
  return undefined;
}

/**
 * The warning a UI gives once when `idleText` is set (checked first, by
 * {@link resolveIdleText}): it names the `messages` keys that take the
 * same sentences, with the same placeholders. `signedOut` is two messages
 * there: `kit.idle.signedOut`, and `kit.idle.signedOutNoActivity` for
 * before the page knows the timeout (where `idleText` read `{duration}` as
 * "a while"). `undefined` when no key is set.
 */
export function idleTextDeprecation(text: UiIdleText): string | undefined {
  const keys = (Object.keys(MAX_LENGTH) as (keyof UiIdleText)[]).filter(
    (key) => text[key] !== undefined,
  );
  if (keys.length === 0) return undefined;
  const names = keys.map((key) =>
    key === "signedOut"
      ? `"kit.idle.signedOut" (and "kit.idle.signedOutNoActivity", shown before the timeout is known, without {duration})`
      : `"kit.idle.${key}"`,
  );
  return `idleText is deprecated and will be removed in 5.0: give the same sentences in messages, per language, under ${names.join(", ")}`;
}
