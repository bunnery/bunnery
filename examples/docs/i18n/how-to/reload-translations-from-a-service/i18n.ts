import type { SourceHelpers } from "@bunnery/i18n";
import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

/** Asks the service for a language, or only whether it changed. */
async function fromService(locale: string, { signal, etag }: SourceHelpers) {
  const headers: Record<string, string> = {};
  if (etag !== undefined) headers["if-none-match"] = etag;
  const url = `http://localhost:4000/${locale}.json`;
  return fetch(url, { signal, headers });
}

export const i18n = createI18n({
  catalogues: [SHOP],
  messages: { fr: fromService },
});
