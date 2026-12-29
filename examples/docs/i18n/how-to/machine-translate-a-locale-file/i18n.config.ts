import type { TranslateRequest } from "@bunnery/i18n";

// A stand-in that swaps a few English words for French ones, so this runs
// without an account. In your app, put a real translator here, such as
// deeplTranslator({ apiKey: Bun.env.DEEPL_API_KEY! }) from @bunnery/i18n/deepl.
const french: [string, string][] = [
  ["Check out", "Payer"],
  ["items", "articles"],
  ["item", "article"],
];

export default {
  translate: {
    name: "stand-in",
    translate: async ({ enValue }: TranslateRequest) =>
      french.reduce((text, [en, fr]) => text.replaceAll(en, fr), enValue),
  },
  limits: { charactersPerDay: 100_000 },
};
