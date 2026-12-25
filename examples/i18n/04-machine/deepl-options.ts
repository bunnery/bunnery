/**
 * DeepL's options and failures, against a stand-in for its API on a local
 * port: formality, a glossary, the language codes DeepL tells apart, the
 * endpoint a key chooses, a `429` tried again after its `Retry-After`, and
 * a wrong key or a spent quota failing the batch. Each step is asserted.
 *
 * ```bash
 * bun 04-machine/deepl-options.ts
 * ```
 *
 * - With no `endpoint`, a key ending in `:fx` (the free plan) goes to
 *   `https://api-free.deepl.com`, any other to `https://api.deepl.com`. This
 *   example reads that from the request it would send, and sends nothing out.
 * - A `429` or a `5xx` is tried again, after the `Retry-After` DeepL sends;
 *   any other status (`403` a wrong key, `456` the quota used up) fails the
 *   batch, and the failure names DeepL's status and message, never the key.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { deeplTranslator } from "@bunnery/i18n/deepl";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("DeepL's options and failures");

const SHOP = defineMessages("shop", {
  /** The checkout button. */
  pay: "Pay now",
});

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (message: unknown, details?: unknown) =>
  void warnings.push(`${String(message)} ${Bun.inspect(details)}`);

/** What the stand-in was sent. */
interface Sent {
  target_lang: string;
  formality?: string;
  glossary_id?: string;
  auth: string | null;
}

let status = 200;
let retryAfterHeader: string | undefined;
let failuresLeft = 0;
const seen: Sent[] = [];

const deepl = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = (await request.json()) as Omit<Sent, "auth"> & {
      text: string[];
    };
    seen.push({
      target_lang: body.target_lang,
      formality: body.formality,
      glossary_id: body.glossary_id,
      auth: request.headers.get("authorization"),
    });
    if (failuresLeft > 0) {
      failuresLeft--;
      return Response.json(
        { message: status === 403 ? "Wrong key" : "Too many requests" },
        {
          status,
          headers: retryAfterHeader ? { "retry-after": retryAfterHeader } : {},
        },
      );
    }
    return Response.json({
      translations: body.text.map((text) => ({
        text: `${body.target_lang}:${text}`,
      })),
    });
  },
});
const endpoint = `http://127.0.0.1:${deepl.port}`;
const apiKey = "example-key-not-a-secret";

/* ------------------------------------------------------------------ */
step("Formality, a glossary and the language codes");

const i18n = createI18n({
  catalogues: [SHOP],
  locales: [
    "en",
    "de",
    "fr-CA",
    "en-GB",
    "en-AU",
    "pt-BR",
    "pt",
    "zh-TW",
    "zh",
  ],
  translate: deeplTranslator({
    apiKey,
    endpoint,
    formality: "more",
    glossaryId: "glossary-shop",
  }),
});
for (const locale of [
  "de",
  "fr-CA",
  "en-GB",
  "en-AU",
  "pt-BR",
  "pt",
  "zh-TW",
  "zh",
]) {
  await i18n.ready(locale);
}
checkEqual("formality sent", seen[0]?.formality, "more");
checkEqual("the glossary sent", seen[0]?.glossary_id, "glossary-shop");
checkEqual(
  "the key goes in DeepL's header",
  seen[0]?.auth,
  `DeepL-Auth-Key ${apiKey}`,
);
const targets = seen.map((each) => each.target_lang);
show("target languages", targets);
checkEqual("fr-CA asks for French", targets.includes("FR"), true);
checkEqual(
  "English is never sent for translation, en-GB and en-AU included",
  targets.some((each) => each.startsWith("EN")),
  false,
);
checkEqual(
  "pt-BR and other Portuguese",
  [targets.includes("PT-BR"), targets.includes("PT-PT")],
  [true, true],
);
checkEqual(
  "traditional and simplified Chinese",
  [targets.includes("ZH-HANT"), targets.includes("ZH-HANS")],
  [true, true],
);
checkEqual("German translated", i18n.forLocale("de").t(SHOP.pay), "DE:Pay now");
i18n.close();

/* ------------------------------------------------------------------ */
step("The endpoint a key chooses, read from the request it would send");

const urls: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  urls.push(String(input instanceof Request ? input.url : input));
  return Response.json({ translations: [{ text: "x" }] });
}) as typeof fetch;
await deeplTranslator({ apiKey: "example-key-not-a-secret:fx" }).translate({
  lang: "de",
  message: "shop.pay",
  enValue: "Pay now",
  signal: AbortSignal.timeout(5_000),
});
await deeplTranslator({ apiKey }).translate({
  lang: "de",
  message: "shop.pay",
  enValue: "Pay now",
  signal: AbortSignal.timeout(5_000),
});
globalThis.fetch = realFetch;
check(
  "a :fx key goes to the free API",
  urls[0]?.startsWith("https://api-free.deepl.com/") ?? false,
  urls,
);
check(
  "any other key to the paid API",
  urls[1]?.startsWith("https://api.deepl.com/") ?? false,
  urls,
);

/* ------------------------------------------------------------------ */
step("A 429 is tried again after its Retry-After");

seen.length = 0;
status = 429;
retryAfterHeader = "1";
failuresLeft = 1;
const busy = createI18n({
  catalogues: [SHOP],
  locales: ["en", "it"],
  limits: { retries: 2, cooldownMs: 0 },
  translate: deeplTranslator({ apiKey, endpoint }),
});
const started = performance.now();
await busy.ready("it");
const waited = performance.now() - started;
checkEqual(
  "translated on the second request",
  busy.forLocale("it").t(SHOP.pay),
  "IT:Pay now",
);
checkEqual("two requests", seen.length, 2);
check("about a second apart, as Retry-After asked", waited >= 900, waited);
busy.close();

/* ------------------------------------------------------------------ */
step("A wrong key fails the batch, without naming the key");

seen.length = 0;
status = 403;
retryAfterHeader = undefined;
failuresLeft = 10;
warnings.length = 0;
const wrongKey = createI18n({
  catalogues: [SHOP],
  locales: ["en", "es"],
  limits: { retries: 2, cooldownMs: 60_000 },
  translate: deeplTranslator({ apiKey, endpoint }),
});
await wrongKey.ready("es");
checkEqual(
  "the English shows",
  wrongKey.forLocale("es").t(SHOP.pay),
  "Pay now",
);
check("DeepL was asked", seen.length >= 1, seen.length);
check(
  "the warning names DeepL's status",
  warnings.some((each) => each.includes("403")),
  warnings,
);
check(
  "and never the key",
  !warnings.some((each) => each.includes(apiKey)),
  warnings,
);
wrongKey.close();

/* ------------------------------------------------------------------ */
step("Refusals");

await checkRejects(
  "a formality DeepL does not take",
  () => deeplTranslator({ apiKey, formality: "casual" as "more" }),
  { name: "TypeError", message: /formality must be one of/ },
);
await checkRejects(
  "an empty glossary id",
  () => deeplTranslator({ apiKey, glossaryId: "" }),
  { name: "TypeError", message: /glossaryId must be a non-empty string/ },
);

await deepl.stop(true);
console.warn = originalWarn;
summary();
