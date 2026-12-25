/** What the `./http` entry's parts share: reaching an instance's internals. */
import type { I18n } from "../i18n";
import type { I18nInternals } from "../internals";
import { internalsOf } from "../internals";

/** The internals of `i18n`, or a `TypeError` from `fn` for anything `createI18n()` did not make. */
export function internalsFor(i18n: I18n, fn: string): I18nInternals {
  const internals = internalsOf(i18n);
  if (internals === undefined) {
    throw new TypeError(`${fn}: i18n must be an instance createI18n() made`);
  }
  return internals;
}
