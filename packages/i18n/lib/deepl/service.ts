/**
 * What `deeplTranslator()` needs to know of DeepL's service: its two base
 * URLs, its language codes and its `Retry-After`. Browser-safe and pure;
 * nothing runs at load.
 */

/** DeepL's base URL for a key of the free plan, which ends in `:fx`. */
const FREE = "https://api-free.deepl.com";

/** DeepL's base URL for any other key. */
const PRO = "https://api.deepl.com";

/** The base URL `deeplTranslator()` calls for `apiKey` when no `endpoint` is given. */
export function endpointFor(apiKey: string): string {
  return apiKey.endsWith(":fx") ? FREE : PRO;
}

/**
 * DeepL's target language for a BCP 47 tag: the language alone, upper case,
 * but for English, Portuguese and Chinese, whose variants DeepL tells apart
 * (`en-GB` is `EN-GB`, any other English `EN-US`; `pt-BR` is `PT-BR`, any
 * other Portuguese `PT-PT`; traditional Chinese, by script or by region
 * `TW`, `HK` or `MO`, is `ZH-HANT`, any other `ZH-HANS`).
 */
export function targetLanguage(lang: string): string {
  const [language = "", ...rest] = lang.split("-");
  const primary = language.toLowerCase();
  const subtags = rest.map((each) => each.toUpperCase());
  if (primary === "en") return subtags.includes("GB") ? "EN-GB" : "EN-US";
  if (primary === "pt") return subtags.includes("BR") ? "PT-BR" : "PT-PT";
  if (primary === "zh") {
    return subtags.some((each) => ["HANT", "TW", "HK", "MO"].includes(each))
      ? "ZH-HANT"
      : "ZH-HANS";
  }
  return primary.toUpperCase();
}

/** The wait a `Retry-After` header asks for, in milliseconds, or `undefined`. */
export function retryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}
