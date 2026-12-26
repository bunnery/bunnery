import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

// Each language is read the first time a reader needs it.
const messages: Record<string, () => Promise<string>> = {};
for (const file of new Bun.Glob("*.json").scanSync("locales")) {
  const locale = file.replace(/\.json$/, "");
  messages[locale] = () => Bun.file(`locales/${file}`).text();
}

export const i18n = createI18n({ catalogues: [SHOP], messages });
