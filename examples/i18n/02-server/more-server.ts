/**
 * The rest of the server side: the language chosen on a plain `Bun.serve`
 * with no router, a view's `res.locals.t`, who may read a page's
 * translations, and the adapter's own error answers translated by code.
 * Each step is asserted.
 *
 * ```bash
 * bun 02-server/more-server.ts
 * ```
 *
 * - Without @bunnery/common the root entry is enough: `negotiate()` reads the
 *   header and a stored choice, and the app sets `Content-Language` and
 *   `Vary` itself.
 * - `i18nRoutes`' `authorize` returning `false` answers `403` with a problem
 *   whose code is `FORBIDDEN`; a locale that is not offered goes on to the
 *   next handler.
 * - An answer from the adapter's error handler is translated too, and says
 *   its language in `Content-Language` like any other.
 */
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import {
  i18nMiddleware,
  i18nRoutes,
  translateProblems,
} from "@bunnery/i18n/http";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("More of the server side");

const PAGE = defineMessages("page", {
  /** The greeting at the top of the home page. */
  welcome: "Welcome back, {name}",
});
const PROBLEMS = defineMessages("problems", {
  /** The title of an answer refused for a missing permission. */
  NOT_ALLOWED: "You may not do that",
});

const i18n = createI18n({
  catalogues: [PAGE, PROBLEMS],
  messages: {
    es: {
      "page.welcome": "Hola de nuevo, {name}",
      "problems.NOT_ALLOWED": "No puedes hacer eso",
    },
  },
});

/* ------------------------------------------------------------------ */
step("A plain Bun.serve: negotiate() and the headers by hand");

const plain = Bun.serve({
  port: 0,
  fetch(request) {
    const stored = /(?:^|;\s*)lang=([^;]+)/.exec(
      request.headers.get("cookie") ?? "",
    )?.[1];
    const locale = i18n.negotiate(request.headers.get("accept-language"), {
      stored,
    });
    const text = i18n.forLocale(locale);
    return new Response(text.t(PAGE.welcome, { name: "Ada" }), {
      headers: {
        "content-language": text.locale,
        vary: "Accept-Language, Cookie",
      },
    });
  },
});

const spanish = await fetch(plain.url, {
  headers: { "accept-language": "es-MX, en;q=0.5" },
});
checkEqual("es-MX finds Spanish", await spanish.text(), "Hola de nuevo, Ada");
checkEqual("Content-Language", spanish.headers.get("content-language"), "es");
const stored = await fetch(plain.url, {
  headers: { "accept-language": "es", cookie: "lang=en" },
});
checkEqual(
  "a stored choice wins over the header",
  await stored.text(),
  "Welcome back, Ada",
);
const notOffered = await fetch(plain.url, {
  headers: { "accept-language": "es", cookie: "lang=ja" },
});
checkEqual(
  "a stored choice that is not offered is ignored",
  await notOffered.text(),
  "Hola de nuevo, Ada",
);
await plain.stop(true);

/* ------------------------------------------------------------------ */
step("A view reads res.locals.t");

const app = new BunHttpAdapter();
app.use(i18nMiddleware(i18n));
app.use(translateProblems(i18n, PROBLEMS));
app.use(
  "/i18n",
  i18nRoutes(i18n, {
    authorize: (req) => req.get("authorization") === "Bearer reader",
  }),
);
app.get("/home", (_req, res) => {
  // What a template engine is handed: the locale and its t().
  const { locale, t } = res.locals as {
    locale: string;
    t: (entry: typeof PAGE.welcome, args: { name: string }) => string;
  };
  res
    .type("html")
    .send(
      `<html lang="${locale}"><h1>${t(PAGE.welcome, { name: "Ada" })}</h1></html>`,
    );
});
app.get("/delete", () => {
  throw Object.assign(new Error("not allowed"), {
    status: 403,
    code: "NOT_ALLOWED",
  });
});
app.setErrorHandler((error, _req, res) => {
  const { status, code } = error as Error & { status: number; code: string };
  res.status(status).json({ code, title: "You may not do that" });
});
app.get("/fallthrough", (_req, res) => res.send("next handler"));

const home = await app.fetch("/home", { headers: { "accept-language": "es" } });
const page = await home.text();
show("the page", page);
checkEqual(
  "the view's locale and text",
  page,
  '<html lang="es"><h1>Hola de nuevo, Ada</h1></html>',
);

/* ------------------------------------------------------------------ */
step("Who may read a page's translations");

const refused = await app.fetch("/i18n/es.json");
checkEqual("no permission: 403", refused.status, 403);
checkEqual(
  "as a problem",
  refused.headers.get("content-type")?.split(";")[0],
  "application/problem+json",
);
checkEqual(
  "its code",
  ((await refused.json()) as { code: string }).code,
  "FORBIDDEN",
);

const allowed = await app.fetch("/i18n/es.json", {
  headers: { authorization: "Bearer reader" },
});
checkEqual("with permission: 200", allowed.status, 200);
checkEqual("the Spanish table", await allowed.json(), {
  "page.welcome": "Hola de nuevo, {name}",
  "problems.NOT_ALLOWED": "No puedes hacer eso",
});
checkEqual("no-cache", allowed.headers.get("cache-control"), "no-cache");

const head = await app.fetch("/i18n/es.json", {
  method: "HEAD",
  headers: { authorization: "Bearer reader" },
});
checkEqual("HEAD answers too", head.status, 200);
check(
  "with the same ETag",
  head.headers.get("etag") === allowed.headers.get("etag"),
  {
    head: head.headers.get("etag"),
    get: allowed.headers.get("etag"),
  },
);

const notServed = await app.fetch("/i18n/ja.json", {
  headers: { authorization: "Bearer reader" },
});
checkEqual(
  "a locale not offered goes on: 404 from the app",
  notServed.status,
  404,
);

/* ------------------------------------------------------------------ */
step("The adapter's own error answer, translated by its code");

const failed = await app.fetch("/delete", {
  headers: { "accept-language": "es" },
});
checkEqual("its status", failed.status, 403);
const problem = (await failed.json()) as { code: string; title: string };
checkEqual("its title in Spanish", problem.title, "No puedes hacer eso");
checkEqual("its code kept", problem.code, "NOT_ALLOWED");
checkEqual(
  "its Content-Language",
  failed.headers.get("content-language"),
  "es",
);

/* ------------------------------------------------------------------ */
step("A catalogue the instance does not hold");

const OTHER = defineMessages("other", {
  /** Never added to the instance. */
  NOT_FOUND: "Not found",
});
await checkRejects(
  "translateProblems refuses it",
  () => translateProblems(i18n, OTHER),
  {
    name: "TypeError",
  },
);

summary();
