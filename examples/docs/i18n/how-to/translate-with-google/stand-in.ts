import { z } from "zod";

// A small stand-in for Cloud Translation's v2 API, so the example runs
// without a key. It swaps a few English words for French ones, keeps each
// <span translate="no">, and answers HTML, as Google does.
const french: [string, string][] = [
  ["Hello", "Bonjour"],
  ["Your parcel left on", "Votre colis est parti"],
  ["it's on its way", "il est en route"],
  ["&amp;", "et"],
];

/** What @bunnery/i18n sends: the HTML and the language. */
const Asked = z.object({ q: z.string(), target: z.string() });

Bun.serve({
  port: 4000,
  async fetch(request) {
    const asked = Asked.parse(await request.json());
    console.log(`Google stand-in: into ${asked.target}: ${asked.q}`);
    const translatedText = french
      .reduce((text, [en, fr]) => text.replaceAll(en, fr), asked.q)
      .replaceAll("'", "&#39;");
    return Response.json({ data: { translations: [{ translatedText }] } });
  },
});
console.log("Google stand-in at http://localhost:4000");
