/**
 * A server that answers in each request's language. `i18nMiddleware` picks
 * it, `translateProblems` translates error answers by their `code`, and
 * `i18nRoutes` serves a page its translations. Every request goes through
 * the adapter's `fetch()`, with no port.
 *
 * ```bash
 * bun 02-server/middleware.ts
 * ```
 *
 * - The language is the reader's stored choice in a cookie when it names an
 *   offered language, else the first one `Accept-Language` asks for that is
 *   offered, else the fallback.
 * - Every answer carries `Content-Language` and `Vary`, so a cache keeps one
 *   copy per language.
 * - An error answer is translated by its `code`, never by its text, and the
 *   code stays, so a client still acts on it.
 */
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import type { I18nRequest } from "@bunnery/i18n/http";
import {
  i18nMiddleware,
  i18nRoutes,
  translateProblems,
} from "@bunnery/i18n/http";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Answering in each request's language");

const ORDERS = defineMessages("orders", {
  /** How many orders the reader has. */
  count: "You have {count, plural, one {# order} other {# orders}}",
});
const PROBLEMS = defineMessages("problems", {
  /** An error answer's title when nothing is at the address. */
  NOT_FOUND: "Not found",
  /** Its detail; instance is the address asked for. */
  NOT_FOUND_detail: "Nothing is at {instance}",
});

const i18n = createI18n({
  catalogues: [ORDERS, PROBLEMS],
  messages: {
    fr: {
      "orders.count":
        "Vous avez {count, plural, one {# commande} many {# de commandes} other {# commandes}}",
      "problems.NOT_FOUND": "Introuvable",
      "problems.NOT_FOUND_detail": "Il n’y a rien à {instance}",
    },
  },
});

const app = new BunHttpAdapter();
app.use(i18nMiddleware(i18n, { cookie: "lang" }));
app.use(translateProblems(i18n, PROBLEMS));
app.use("/i18n", i18nRoutes(i18n));

app.get("/orders", (req: I18nRequest, res) => {
  res.send(req.t!(ORDERS.count, { count: 2 }));
});
app.get("/orders/:id", (req, res) => {
  res.status(404).json({
    code: "NOT_FOUND",
    title: "Not found",
    detail: `Nothing is at ${req.path}`,
    instance: req.path,
  });
});

/* ------------------------------------------------------------------ */
step("The header, then the cookie");

const english = await app.fetch("/orders", {
  headers: { "accept-language": "de, en;q=0.5" },
});
checkEqual("German is not offered", await english.text(), "You have 2 orders");
checkEqual(
  "the answer names its language",
  english.headers.get("content-language"),
  "en",
);
show("vary", english.headers.get("vary"));
check(
  "a cache keeps one copy per language",
  english.headers.get("vary")?.includes("Accept-Language") === true,
  english.headers.get("vary"),
);

const chosen = await app.fetch("/orders", {
  headers: { "accept-language": "en", cookie: "lang=fr" },
});
checkEqual(
  "the reader's stored choice wins",
  await chosen.text(),
  "Vous avez 2 commandes",
);

/* ------------------------------------------------------------------ */
step("An error answer, translated by its code");

const missing = await app.fetch("/orders/42", {
  headers: { "accept-language": "fr-FR" },
});
const problem = (await missing.json()) as Record<string, unknown>;
show("problem", problem);
checkEqual("its title", problem.title, "Introuvable");
checkEqual(
  "its detail, with its own instance",
  problem.detail,
  "Il n’y a rien à /orders/42",
);
checkEqual("its code is kept", problem.code, "NOT_FOUND");

/* ------------------------------------------------------------------ */
step("A page loads its translations");

const table = await app.fetch("/i18n/fr.json");
const etag = table.headers.get("etag")!;
const messages = (await table.json()) as Record<string, string>;
checkEqual("French, without the English", Object.keys(messages).sort(), [
  "orders.count",
  "problems.NOT_FOUND",
  "problems.NOT_FOUND_detail",
]);
const again = await app.fetch("/i18n/fr.json", {
  headers: { "if-none-match": etag },
});
checkEqual("asked again with its ETag: not modified", again.status, 304);

summary();
