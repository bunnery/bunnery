/**
 * Machine translation under limits: an adapter that takes a batch, a
 * hand-written translator function, retries, the circuit that stops calling
 * a failing service, a daily budget, a whole language from an NDJSON stream,
 * and the translations kept in a @bunnery/cache cache. Each step is asserted.
 * No real service is called: each translator here is a few lines of code.
 *
 * ```bash
 * bun 04-machine/limits.ts
 * ```
 *
 * - Nothing waits for a translation at render: the English shows at once,
 *   and `ready()` (or a `subscribe()` listener) says when it changed.
 * - A failure is tried again `limits.retries` times; once spent, no call is
 *   made for `limits.cooldownMs` and the text falls back, with one warning.
 * - Past `limits.charactersPerDay` nothing more is sent until tomorrow (UTC),
 *   with one warning.
 * - With `cache.store`, a second instance (a restart, another server) reads
 *   the translations the first one made and calls no translator.
 */
import { createCache, memoryDriver } from "@bunnery/cache";
import { createI18n, defineMessages } from "@bunnery/i18n";
import type { TranslateRequest } from "@bunnery/i18n";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Machine translation under limits");

const SHOP = defineMessages("shop", {
  /** The page's heading. */
  heading: "Your basket",
  /** The checkout button. */
  pay: "Pay now",
  /** Greets the reader; name is a first name. */
  hello: "Hello {name}",
});

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (message: unknown) => void warnings.push(String(message));

/** A stand-in service: upper-cases the text outside the placeholders. */
function shout(text: string): string {
  return text.replaceAll(
    /(\{[^{}]*\})|([^{}]+)/g,
    (_, kept: string, plain: string) => kept ?? plain.toUpperCase(),
  );
}

/* ------------------------------------------------------------------ */
step("An adapter that takes a batch");

const batches: number[] = [];
const batching = createI18n({
  catalogues: [SHOP],
  locales: ["en", "fr"],
  translate: {
    name: "shouty",
    translate: async ({ enValue }) => shout(enValue),
    translateMany: async (requests: readonly TranslateRequest[]) => {
      batches.push(requests.length);
      return requests.map((request) => shout(request.enValue));
    },
  },
});

const before = batching.forLocale("fr").t(SHOP.heading);
checkEqual("at first the English shows", before, "Your basket");
await batching.ready("fr");
const fr = batching.forLocale("fr");
checkEqual("then the translation", fr.t(SHOP.heading), "YOUR BASKET");
checkEqual("an argument kept", fr.t(SHOP.hello, { name: "Ada" }), "HELLO Ada");
checkEqual("the three keys in one batch", batches, [3]);
checkEqual(
  "provenance names the adapter",
  batching.provenance("fr", "shop.pay")?.translator,
  "shouty",
);
batching.close();

/* ------------------------------------------------------------------ */
step("A hand-written function, retried after a failure");

let calls = 0;
const flaky = createI18n({
  catalogues: [SHOP],
  locales: ["en", "de"],
  limits: { retries: 2, cooldownMs: 0 },
  translate: async function flakyService({ enValue }: TranslateRequest) {
    calls++;
    if (calls === 1) {
      // A service that says when to come back: retryAfterMs is honoured.
      throw Object.assign(new Error("busy"), { retryAfterMs: 20 });
    }
    return `DE ${enValue}`;
  },
});
await flaky.ready("de", { catalogues: [SHOP] });
checkEqual(
  "translated on a retry",
  flaky.forLocale("de").t(SHOP.pay),
  "DE Pay now",
);
check("the first call failed and was tried again", calls >= 2, calls);
checkEqual(
  "provenance names the function",
  flaky.provenance("de", "shop.pay")?.translator,
  "flakyService",
);
flaky.close();

/* ------------------------------------------------------------------ */
step("The circuit: retries spent, no call for cooldownMs");

let down = 0;
warnings.length = 0;
const broken = createI18n({
  catalogues: [SHOP],
  locales: ["en", "es"],
  limits: { retries: 1, cooldownMs: 60_000 },
  translate: async () => {
    down++;
    throw new Error("service unavailable");
  },
});
await broken.ready("es");
checkEqual(
  "the text falls back to English",
  broken.forLocale("es").t(SHOP.pay),
  "Pay now",
);
const callsWhenOpen = down;
show("calls before the circuit opened", callsWhenOpen);
check(
  "one warning names the cooldown",
  warnings.some((each) => each.includes("no call for 60000 ms")),
  warnings,
);
await broken.refresh("es");
broken.forLocale("es").t(SHOP.heading);
await Bun.sleep(100);
checkEqual("no call while the circuit is open", down, callsWhenOpen);
broken.close();

/* ------------------------------------------------------------------ */
step("A daily budget of characters");

warnings.length = 0;
const sent: string[] = [];
const budgeted = createI18n({
  catalogues: [SHOP],
  locales: ["en", "it"],
  // "Your basket" is 11 characters, "Pay now" 7: the budget allows one.
  limits: { charactersPerDay: 12, batchSize: 1, concurrency: 1 },
  translate: async ({ enValue }) => {
    sent.push(enValue);
    return `IT ${enValue}`;
  },
});
await budgeted.ready("it");
check("the budget stopped what did not fit", sent.join("").length <= 12, sent);
check(
  "one warning: today's characters are spent",
  warnings.some((each) =>
    each.includes("characters for the translator are spent"),
  ),
  warnings,
);
budgeted.close();

/* ------------------------------------------------------------------ */
step("A whole language from an NDJSON stream");

const ndjson = [
  { key: "shop.heading", message: "Your basket", note: "A page heading" },
  { key: "shop.pay", message: "Pay now" },
  { key: "shop.hello", message: "Hello {name}" },
]
  .map((entry) => JSON.stringify(entry))
  .join("\n");
const notes: (string | undefined)[] = [];
const streamed = createI18n({
  catalogues: [SHOP],
  messages: {
    pt: async (lang, { translate }) =>
      translate(new Blob([ndjson]).stream(), lang),
  },
  translate: async ({ enValue, note }) => {
    notes.push(note);
    return `PT ${enValue}`;
  },
});
await streamed.ready("pt");
checkEqual(
  "every line translated",
  streamed.forLocale("pt").t(SHOP.hello, { name: "Ada" }),
  "PT Hello Ada",
);
check(
  "the stream's note reached the translator",
  notes.includes("A page heading"),
  notes,
);
streamed.close();

/* ------------------------------------------------------------------ */
step("Kept in a @bunnery/cache cache, shared by a second instance");

const cache = createCache({ driver: memoryDriver(), ttl: 60_000 });
let translated = 0;
const options = {
  catalogues: [SHOP],
  locales: ["en", "sv"],
  cache: { store: cache },
  translate: async ({ enValue }: TranslateRequest) => {
    translated++;
    return `SV ${enValue}`;
  },
};
const first = createI18n(options);
await first.ready("sv");
const madeByFirst = translated;
checkEqual("the first instance translated each key", madeByFirst, 3);
first.close();

const second = createI18n(options);
await second.ready("sv");
checkEqual(
  "the second reads them from the cache",
  second.forLocale("sv").t(SHOP.pay),
  "SV Pay now",
);
checkEqual("and calls no translator", translated, madeByFirst);
second.close();
await cache.close();

/* ------------------------------------------------------------------ */
step("Refusals");

await checkRejects(
  "retries below zero",
  () => createI18n({ catalogues: [SHOP], limits: { retries: -1 } }),
  {
    name: "TypeError",
    message: /limits\.retries must be an integer of at least 0/,
  },
);
await checkRejects(
  "a fractional perMinute",
  () => createI18n({ catalogues: [SHOP], limits: { perMinute: 1.5 } }),
  { name: "TypeError", message: /limits\.perMinute must be an integer/ },
);

console.warn = originalWarn;
summary();
