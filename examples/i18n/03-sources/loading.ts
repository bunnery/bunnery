/**
 * Translations loaded from somewhere else: a file, a translation service, a
 * database. A source function is called the first time its language is
 * needed, and nothing waits for it: the text falls back until it arrives.
 *
 * ```bash
 * bun 03-sources/loading.ts
 * ```
 *
 * - A source answers an object, JSON text, or a `fetch` `Response`. A
 *   response's ETag is kept and handed back, and a `304` keeps the copy.
 *   It may answer directly, as a synchronous `bun:sqlite` query does, or
 *   with a promise.
 * - `subscribe()` is told each language whose text changed, and
 *   `ready(locale)` waits for it, for text that is sent once (an e-mail).
 * - A load that fails keeps the last good copy, with one warning.
 */
import { Database } from "bun:sqlite";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Loading translations from a source");

const MAIL = defineMessages("mail", {
  /** The subject of the e-mail sent when an order ships. */
  shipped: "Your order has shipped",
});

// A translation service, served on a free port, that counts its requests
// and answers 304 when the copy the caller has is current.
let version = 1;
let requests = 0;
let failing = false;
const service = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    requests++;
    if (failing) return new Response("down", { status: 503 });
    const etag = `"v${version}"`;
    if (request.headers.get("if-none-match") === etag)
      return new Response(null, { status: 304, headers: { etag } });
    const text =
      version === 1
        ? "Votre commande est partie"
        : "Votre commande a été expédiée";
    return Response.json({ "mail.shipped": text }, { headers: { etag } });
  },
});

const warnings: string[] = [];
const { warn } = console;
console.warn = (message: unknown) => void warnings.push(String(message));

const i18n = createI18n({
  catalogues: [MAIL],
  locales: ["en", "fr"],
  messages: {
    fr: (lang, { signal, etag }) =>
      fetch(`http://127.0.0.1:${service.port}/${lang}.json`, {
        signal,
        headers: etag === undefined ? {} : { "if-none-match": etag },
      }),
  },
});
const changed: string[] = [];
i18n.subscribe((locale) => void changed.push(locale));

/* ------------------------------------------------------------------ */
step("Nothing waits for the first load");

const fr = () => i18n.forLocale("fr");
checkEqual(
  "before it loads: English",
  fr().t(MAIL.shipped),
  "Your order has shipped",
);
await i18n.ready("fr");
checkEqual(
  "once ready: French",
  fr().t(MAIL.shipped),
  "Votre commande est partie",
);
checkEqual("subscribers were told", changed, ["fr"]);

/* ------------------------------------------------------------------ */
step("A reload sends the ETag back");

await i18n.refresh("fr");
checkEqual("unchanged: two requests, no new text", requests, 2);
version = 2;
await i18n.refresh("fr");
checkEqual(
  "changed: the new text",
  fr().t(MAIL.shipped),
  "Votre commande a été expédiée",
);

/* ------------------------------------------------------------------ */
step("A failed load keeps the last copy");

failing = true;
await i18n.refresh("fr");
checkEqual(
  "still French",
  fr().t(MAIL.shipped),
  "Votre commande a été expédiée",
);
show("warning", warnings.at(-1));
checkEqual(
  "one warning says so",
  warnings.at(-1),
  "createI18n: the messages of fr did not load; the last copy is kept",
);

/* ------------------------------------------------------------------ */
step("A synchronous source: a bun:sqlite table");

// bun:sqlite has no async API: the source answers the rows directly, with
// no `async` and no promise.
const db = new Database(":memory:");
db.run("CREATE TABLE messages (locale TEXT, key TEXT, text TEXT)");
db.run("INSERT INTO messages VALUES ('de', 'mail.shipped', ?)", [
  "Ihre Bestellung wurde versandt",
]);
const rows = db.query<{ key: string; text: string }, [string]>(
  "SELECT key, text FROM messages WHERE locale = ?",
);
const fromTable = createI18n({
  catalogues: [MAIL],
  messages: {
    de: (lang) =>
      Object.fromEntries(rows.all(lang).map((row) => [row.key, row.text])),
  },
});
await fromTable.ready("de");
checkEqual(
  "German, from the table",
  fromTable.forLocale("de").t(MAIL.shipped),
  "Ihre Bestellung wurde versandt",
);
fromTable.close();
db.close();

console.warn = warn;
i18n.close();
await service.stop(true);
summary();
