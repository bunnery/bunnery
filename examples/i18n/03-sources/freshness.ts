/**
 * How long a loaded language stays fresh, and what happens when its source
 * is slow, unchanged or wrong. Each step is asserted.
 *
 * ```bash
 * bun 03-sources/freshness.ts
 * ```
 *
 * - After `cache.ttl` a copy is stale: it is still shown while one reload
 *   runs, so no request waits for the source.
 * - `cache.refreshInterval` reloads every loaded locale on a timer;
 *   `close()` stops it.
 * - A source may answer `{ notModified: true }` to keep the copy it has.
 * - A load that takes longer than `cache.timeoutMs` keeps the last good
 *   copy, with one warning. A message in it that does not parse is left out,
 *   with one warning, and the rest are used.
 * - The messages in code win over what a source loads.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Fresh, stale and failed loads");

const MAIL = defineMessages("mail", {
  /** The subject of the shipping e-mail. */
  shipped: "Your order has shipped",
  /** Its greeting; name is the customer's first name. */
  greeting: "Hello {name}",
  /** Its sign-off. */
  bye: "Thanks",
});

// What console.warn was told, so the warnings can be asserted.
const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (message: unknown) => void warnings.push(String(message));

/* ------------------------------------------------------------------ */
step("A stale copy is shown while one reload runs");

let version = 1;
let loads = 0;
let answer: "messages" | "not-modified" | "slow" | "broken" = "messages";

// The source is added the way a deployment would: a function per locale.
const sourced = createI18n({
  catalogues: [MAIL],
  messages: {
    // The same locale twice: `FR` and `fr` name one language. The object is
    // the messages in code, the function the source.
    FR: { "mail.bye": "Merci (in code)" },
    fr: async (_lang, { signal }) => {
      loads++;
      if (answer === "not-modified") return { notModified: true };
      if (answer === "slow") {
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve),
        );
        return {};
      }
      if (answer === "broken") {
        return {
          "mail.shipped": "Expédiée v9",
          "mail.greeting": "{name, plural,",
        };
      }
      return {
        "mail.shipped": `Commande expédiée v${version}`,
        "mail.bye": "Merci (from the source)",
      };
    },
  },
  cache: { ttl: 200, timeoutMs: 300 },
});
const changed: string[] = [];
sourced.subscribe((locale) => void changed.push(locale));

await sourced.ready("fr");
const fr = () => sourced.forLocale("fr");
checkEqual("loaded", fr().t(MAIL.shipped), "Commande expédiée v1");
checkEqual("one load", loads, 1);

version = 2;
await Bun.sleep(250); // past the ttl
checkEqual(
  "stale: the old copy is shown at once",
  fr().t(MAIL.shipped),
  "Commande expédiée v1",
);
await waitFor(
  "the reload",
  () => fr().t(MAIL.shipped) === "Commande expédiée v2",
);
checkEqual("then the new copy, after one reload", loads, 2);
check("subscribers were told", changed.length >= 2, changed);

/* ------------------------------------------------------------------ */
step("{ notModified: true } keeps the copy");

answer = "not-modified";
await sourced.refresh("fr");
checkEqual(
  "still the copy it had",
  fr().t(MAIL.shipped),
  "Commande expédiée v2",
);
checkEqual("the source was asked", loads, 3);

/* ------------------------------------------------------------------ */
step("A load past cache.timeoutMs keeps the last good copy");

answer = "slow";
warnings.length = 0;
const started = performance.now();
await sourced.refresh("fr");
const took = performance.now() - started;
show("the slow load gave up after", `${took.toFixed(0)} ms`);
check("near the 300 ms timeout", took >= 250 && took < 2_000, took);
checkEqual(
  "the last good copy is kept",
  fr().t(MAIL.shipped),
  "Commande expédiée v2",
);
checkEqual("one warning", warnings.length, 1);
show("the warning", warnings[0]);

/* ------------------------------------------------------------------ */
step("A message that does not parse is left out, the rest used");

answer = "broken";
warnings.length = 0;
await sourced.refresh("fr");
checkEqual("the good message is used", fr().t(MAIL.shipped), "Expédiée v9");
checkEqual(
  "the broken one falls back to English",
  fr().t(MAIL.greeting, { name: "Ada" }),
  "Hello Ada",
);
checkEqual("one warning", warnings.length, 1);
check(
  "naming the key",
  warnings[0]?.includes("mail.greeting") ?? false,
  warnings,
);

/* ------------------------------------------------------------------ */
step("The messages in code win over a source");

answer = "messages";
await sourced.refresh("fr");
checkEqual(
  "the source's own message is used",
  fr().t(MAIL.shipped),
  "Commande expédiée v2",
);
checkEqual(
  "the code's message wins over the source's",
  fr().t(MAIL.bye),
  "Merci (in code)",
);

/* ------------------------------------------------------------------ */
step("cache.refreshInterval reloads on a timer, close() stops it");

let ticks = 0;
const timed = createI18n({
  catalogues: [MAIL],
  messages: {
    de: async () => {
      ticks++;
      return { "mail.shipped": `Versandt ${ticks}` };
    },
  },
  cache: { refreshInterval: 50 },
});
await timed.ready("de");
await waitFor("three reloads", () => ticks >= 4);
timed.close();
const atClose = ticks;
await Bun.sleep(200);
checkEqual("no reload after close()", ticks, atClose);

/* ------------------------------------------------------------------ */
step("Refusals at start-up");

await checkRejects(
  "a negative ttl",
  () => createI18n({ catalogues: [MAIL], cache: { ttl: -1 } }),
  { name: "TypeError", message: /cache\.ttl must be a number of at least 0/ },
);
await checkRejects(
  "a zero timeout",
  () => createI18n({ catalogues: [MAIL], cache: { timeoutMs: 0 } }),
  { name: "TypeError", message: /cache\.timeoutMs/ },
);
await checkRejects(
  "a store without get and set",
  () =>
    createI18n({
      catalogues: [MAIL],
      cache: { store: {} as never },
    }),
  { name: "TypeError", message: /cache\.store must have get\(key\) and set/ },
);

sourced.close();
console.warn = originalWarn;
summary();
