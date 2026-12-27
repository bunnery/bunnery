import { z } from "zod";

// A small stand-in for DeepL's text translation API, so the example
// runs without a key: it swaps a few English words for German ones and
// keeps every XML element DeepL is asked to keep.
const german: [string, string][] = [
  ["Hello", "Hallo"],
  ["in your basket", "im Warenkorb"],
  ["items", "Artikel"],
  ["item", "Artikel"],
];

/** What @bunnery/i18n sends: the texts, as XML, and the language. */
const Asked = z.object({
  text: z.array(z.string()),
  target_lang: z.string(),
});

Bun.serve({
  port: 4000,
  async fetch(request) {
    const asked = Asked.parse(await request.json());
    console.log(
      `DeepL stand-in: ${asked.text.length} texts into ${asked.target_lang}`,
    );
    const translations = asked.text.map((xml) => ({
      text: german.reduce((text, [en, de]) => text.replaceAll(en, de), xml),
    }));
    return Response.json({ translations });
  },
});
console.log("DeepL stand-in at http://localhost:4000");
