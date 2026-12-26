import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

// Each file in locales/ is a language: fr.json holds the French.
const messages: Record<string, string> = {};
for (const file of new Bun.Glob("*.json").scanSync("locales")) {
  const locale = file.replace(/\.json$/, "");
  messages[locale] = await Bun.file(`locales/${file}`).text();
}

export const i18n = createI18n({ catalogues: [SHOP], messages });
