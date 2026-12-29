import type { MachineTranslator, TranslateRequest } from "@bunnery/i18n";
import { z } from "zod";

/** What Cloud Translation's v2 API answers. */
const Answer = z.object({
  data: z.object({
    translations: z.array(z.object({ translatedText: z.string() })),
  }),
});

const PLACEHOLDER = /\{[^{}]*\}/g;
const KEPT = /<span translate="no">(\d+)<\/span>/g;

/** Writes text as HTML, so `&` and `<` reach the service as text. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Reads the HTML entities the service answers back into text. */
function unescapeHtml(html: string): string {
  return html
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** Google Cloud Translation as a @bunnery/i18n translator. */
export function googleTranslator(options: {
  /** The API key. Keep it on the server. */
  apiKey: string;
  /** Default: Google's own address. */
  endpoint?: string;
}): MachineTranslator {
  const endpoint = options.endpoint ?? "https://translation.googleapis.com";
  return {
    name: "google",
    async translate({ lang, enValue, signal }: TranslateRequest) {
      // Each {placeholder} becomes an element Google leaves alone.
      const kept: string[] = [];
      const html = escapeHtml(enValue).replace(PLACEHOLDER, (placeholder) => {
        kept.push(placeholder);
        return `<span translate="no">${kept.length - 1}</span>`;
      });
      const response = await fetch(`${endpoint}/language/translate/v2`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": options.apiKey,
        },
        body: JSON.stringify({
          q: html,
          source: "en",
          target: lang,
          format: "html",
        }),
        signal,
      });
      if (!response.ok) {
        // A wrong key or a disabled API: another try would fail the same way.
        throw Object.assign(new Error(`Google answered ${response.status}`), {
          retryable: response.status !== 401 && response.status !== 403,
        });
      }
      const answer = Answer.parse(await response.json());
      const translated = answer.data.translations[0]?.translatedText ?? "";
      // Put the placeholders back, then read the HTML as text.
      return unescapeHtml(
        translated.replace(KEPT, (_, at: string) => kept[Number(at)] ?? ""),
      );
    },
  };
}
