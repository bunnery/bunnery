/**
 * The translation keys an app's fields name (`authFields()`' `messages:
 * { maxLength: { key } }`), read when `authUi()` is made, so a host's
 * `messages` and `i18n` may hold text for them: each key's English and the
 * arguments it uses join the pages' own, which the start-up checks and the
 * page's lookups then cover. The fields are read from the instance's
 * `user.additionalFields`, where `authFields()` marks each one, without
 * waiting for `describeAuth`.
 */
import type { ConfigFail } from "../kit/options";
import type { MessageEntry, MessageTable } from "../kit/browser/i18n/check";
import type { AuthFieldMessages } from "./browser/description";
import type { AuthUiOptions } from "./types";
import { markedDescription } from "@bunnery/auth/lib/ui/marker";
import { fieldKeyEnglish } from "./browser/fieldKeys";

/** The keys the app's fields name: their English, and what each uses. */
export interface FieldKeyCatalogue {
  /** Each key's English, as an ICU message with the rule's values as arguments. */
  readonly english: Readonly<Record<string, string>>;
  /** Each key's arguments (and no tags), as the pages' own table lists them. */
  readonly table: Readonly<Record<string, MessageEntry>>;
}

/** Where `user.additionalFields` sits on an instance's options. */
function additionalFieldsOf(
  auth: AuthUiOptions["auth"],
): Readonly<Record<string, object>> {
  const fields = auth.options.user?.additionalFields;
  return typeof fields === "object" && fields !== null ? fields : {};
}

/**
 * The keys the fields `authFields()` declared on `auth` name, with their
 * English; `own` is the pages' own table, whose keys a field may not take. Two rules naming one key must have the same English and
 * arguments, or the key would read two ways: that is a `ConfigError`, as is
 * a key the pages already use.
 */
export function fieldKeyCatalogue(
  auth: AuthUiOptions["auth"],
  own: MessageTable,
  fail: ConfigFail,
): FieldKeyCatalogue {
  const english: Record<string, string> = {};
  const table: Record<string, MessageEntry> = {};
  for (const [name, entry] of Object.entries(additionalFieldsOf(auth))) {
    const field = markedDescription(entry);
    if (field?.messageKeys === undefined) continue;
    for (const [rule, key] of Object.entries(field.messageKeys)) {
      if (key === undefined || !isRule(rule, field.messages)) continue;
      if (Object.hasOwn(own, key)) {
        throw fail(
          `the field "${name}" names the key ${key} for messages.${rule}, which is one of the pages' own keys; choose a key of the app's namespace`,
          { field: name, key },
        );
      }
      const worded = fieldKeyEnglish(field, rule);
      const before = english[key];
      if (before !== undefined && before !== worded.english) {
        throw fail(
          `the key ${key} words two messages ("${before}" and "${worded.english}"); give each its own key`,
          { field: name, key },
        );
      }
      english[key] = worded.english;
      table[key] = Object.freeze({ args: worded.args, tags: [] });
    }
  }
  return { english, table };
}

/** Whether `rule` is one of `messages`' rules. */
function isRule(
  rule: string,
  messages: AuthFieldMessages,
): rule is keyof AuthFieldMessages {
  return Object.hasOwn(messages, rule);
}
