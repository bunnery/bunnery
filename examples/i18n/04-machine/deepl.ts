/**
 * DeepL as the translator, here against a stand-in for DeepL's API on a
 * local port, so the example needs no account and sends nothing out. With a
 * real key, leave `endpoint` out: a key ending in `:fx` goes to the free
 * API, any other to the paid one.
 *
 * ```bash
 * bun 04-machine/deepl.ts
 * ```
 *
 * - Each message travels as XML: its placeholders, plurals and tags become
 *   elements DeepL keeps in place, and the answer is turned back into ICU.
 * - A plural is sent with every form the target language uses, so Polish
 *   comes back with its `few` and `many`.
 * - A message's note for translators goes along as DeepL's `context` when
 *   the English comes with notes: from `bunnery-i18n translate`, which reads
 *   them from the source, or a stream of `{ key, message, note }` lines.
 * - Keep the key on a server: a page should load its translations from the
 *   server's `i18nRoutes`.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { deeplTranslator } from "@bunnery/i18n/deepl";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Translating with DeepL");

// Stands in for DeepL: "translates" by upper-casing the text outside the
// markup, and records what it was sent.
const seen: { text: string[]; target_lang: string }[] = [];
const deepl = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = (await request.json()) as (typeof seen)[number];
    seen.push(body);
    const translations = body.text.map((text) => ({
      text: text
        .split(/(<[^>]*>|&[^;]+;)/)
        .map((part, at) => (at % 2 === 0 ? part.toUpperCase() : part))
        .join(""),
    }));
    return Response.json({ translations });
  },
});

const FILES = defineMessages("files", {
  /** How many files the reader picked. */
  picked: "{count, plural, one {# file picked} other {# files picked}}",
  /** A link to the upload page; keep the tags around the linked words. */
  more: "<link>Upload more</link>",
});

const i18n = createI18n({
  catalogues: [FILES],
  locales: ["en", "pl"],
  translate: deeplTranslator({
    apiKey: "example-key-not-a-secret:fx",
    endpoint: `http://127.0.0.1:${deepl.port}`,
  }),
});
await i18n.ready("pl");
const pl = i18n.forLocale("pl");

/* ------------------------------------------------------------------ */
step("What DeepL is sent");

show(
  "text",
  seen.flatMap((request) => request.text),
);
check(
  "a plural travels as elements, one per Polish form",
  seen.some((request) =>
    request.text.some((text) => text.includes('<c i="') && !text.includes("{")),
  ),
  seen,
);
checkEqual("one request for the language", seen.length, 1);

/* ------------------------------------------------------------------ */
step("What the page shows");

checkEqual("a Polish form", pl.t(FILES.picked, { count: 3 }), "3 FILES PICKED");
checkEqual(
  "the tag is kept",
  pl.rich(FILES.more, { link: (children) => `[${children.join("")}]` }),
  ["[UPLOAD MORE]"],
);

i18n.close();
await deepl.stop(true);
summary();
