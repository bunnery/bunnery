import { Database } from "bun:sqlite";
import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

const db = new Database("translations.sqlite", { readonly: true });
const rows = db.prepare<{ key: string; message: string }, string>(
  "SELECT key, message FROM translations WHERE locale = ?",
);

/** One language's messages, by key, as the table holds them. */
function fromTable(locale: string) {
  const messages: Record<string, string> = {};
  for (const row of rows.all(locale)) messages[row.key] = row.message;
  return messages;
}

export const i18n = createI18n({
  catalogues: [SHOP],
  messages: { fr: fromTable, de: fromTable },
  cache: { refreshInterval: 60_000 },
});
