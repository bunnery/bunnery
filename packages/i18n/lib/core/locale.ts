/**
 * Locales: canonical tags, the `Accept-Language` header, RFC 4647 lookup,
 * the chain a message is looked up along, and the writing direction.
 * Browser-safe and pure: nothing done at load.
 */
import type { TextDirection } from "./types";

/** The canonical form of a BCP 47 tag (`"pt-br"` → `"pt-BR"`), or `undefined` for one that is not a tag. */
export function canonicalLocale<TTag>(tag: TTag): string | undefined {
  if (typeof tag !== "string" || tag === "" || tag.length > 64) {
    return undefined;
  }
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

/** The most tags {@link parseAcceptLanguage} keeps: a header listing more is read up to here. */
export const MAX_ACCEPT_LANGUAGE_TAGS = 8;

/** The most characters of an `Accept-Language` header read. */
export const MAX_ACCEPT_LANGUAGE_LENGTH = 512;

/** A weight below this is ignored, as is `*`. */
const MIN_WEIGHT = 0.1;

/**
 * The tags of an `Accept-Language` header, canonical, by weight (highest
 * first, the header's order among equals): at most
 * {@link MAX_ACCEPT_LANGUAGE_TAGS}, from its first
 * {@link MAX_ACCEPT_LANGUAGE_LENGTH} characters. `*`, a weight below `0.1`
 * and anything that is not a tag are left out.
 */
export function parseAcceptLanguage(
  header: string | null | undefined,
): string[] {
  if (typeof header !== "string" || header === "") return [];
  const weighted: { tag: string; weight: number; order: number }[] = [];
  const items = header.slice(0, MAX_ACCEPT_LANGUAGE_LENGTH).split(",");
  for (let order = 0; order < items.length; order++) {
    if (weighted.length >= MAX_ACCEPT_LANGUAGE_TAGS) break;
    const [range = "", ...params] = items[order]!.split(";");
    const name = range.trim();
    if (name === "" || name === "*") continue;
    let weight = 1;
    for (const param of params) {
      const [key, value] = param.split("=");
      if (key?.trim().toLowerCase() === "q") {
        const parsed = Number(value?.trim());
        weight = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (weight < MIN_WEIGHT) continue;
    const tag = canonicalLocale(name);
    if (tag !== undefined) weighted.push({ tag, weight, order });
  }
  weighted.sort((a, b) => b.weight - a.weight || a.order - b.order);
  return weighted.map((each) => each.tag);
}

/**
 * The tags `tag` falls back through, most specific first: `zh-Hant-TW`,
 * `zh-Hant`, `zh` (RFC 4647, section 3.4: a single-letter subtag left at the end
 * removed with the one after it).
 */
export function truncations(tag: string): string[] {
  const out = [tag];
  let subtags = tag.split("-");
  while (subtags.length > 1) {
    subtags = subtags.slice(0, -1);
    if (subtags.at(-1)!.length === 1) subtags = subtags.slice(0, -1);
    if (subtags.length > 0) out.push(subtags.join("-"));
  }
  return out;
}

/**
 * RFC 4647 lookup: the first of `requested` (canonical tags, in order of
 * preference) that is one of `available`, trying each with its last subtag
 * removed in turn; `undefined` when none is.
 */
export function lookupLocale(
  requested: readonly string[],
  available: ReadonlySet<string>,
): string | undefined {
  for (const tag of requested) {
    for (const candidate of truncations(tag)) {
      if (available.has(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * The locales a message is looked up in for `locale`, in order: the locale,
 * its less specific tags, then the same for `fallback`, each once.
 */
export function localeChain(locale: string, fallback: string): string[] {
  return [...new Set([...truncations(locale), ...truncations(fallback)])];
}

/** Languages written right to left, for an engine without `Intl.Locale`'s text info. */
const RIGHT_TO_LEFT = new Set([
  "ar",
  "fa",
  "he",
  "ur",
  "ps",
  "sd",
  "yi",
  "dv",
  "ckb",
]);

/**
 * The direction `Intl.Locale`'s text info reports (`getTextInfo()`, or the
 * older `textInfo` getter): `"ltr"`, `"rtl"`, or `undefined` for anything
 * else, or for an engine without it.
 */
function readDirection(info: unknown): TextDirection | undefined {
  if (typeof info !== "object" || info === null || !("direction" in info)) {
    return undefined;
  }
  return info.direction === "rtl" || info.direction === "ltr"
    ? info.direction
    : undefined;
}

/**
 * The direction an `Intl.Locale` reports, from `getTextInfo()` or the older
 * `textInfo` getter. An engine may have neither, and the TypeScript libs
 * differ on which they declare (ES2022's has neither), so both are read.
 */
function readLocaleDirection(locale: object): TextDirection | undefined {
  if ("getTextInfo" in locale && typeof locale.getTextInfo === "function") {
    return readDirection(Reflect.apply(locale.getTextInfo, locale, []));
  }
  return "textInfo" in locale ? readDirection(locale.textInfo) : undefined;
}

/**
 * The writing direction of a locale: what `Intl.Locale` reports where the
 * engine has it (`getTextInfo()`, or the older `textInfo`), else a short
 * list of right-to-left languages.
 */
export function localeDirection(locale: string): TextDirection {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(locale);
  } catch {
    return "ltr";
  }
  const direction = readLocaleDirection(parsed);
  if (direction !== undefined) return direction;
  return RIGHT_TO_LEFT.has(parsed.language) ? "rtl" : "ltr";
}
