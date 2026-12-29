/**
 * `./http` on a real @bunnery/common router, socket-free (`fetch()`):
 * the middleware's language, headers and request members; the routes'
 * tables, revalidation and refusals; and error answers translated by their
 * code, on a route's answer and on the adapter's own error handling.
 */
import type { I18nRequest } from "../../lib/http/index";
import type { I18n } from "../../lib/index";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter, BunRouter } from "@bunnery/common";
import {
  i18nMiddleware,
  i18nRoutes,
  translateProblems,
} from "../../lib/http/index";
import { createI18n, defineMessages } from "../../lib/index";
import { fakeTranslator } from "../../lib/testing/index";
import { SHOP } from "../n2/helpers";

const PROBLEMS = defineMessages("problems", {
  NOT_FOUND: "Not found",
  NOT_FOUND_detail: "Nothing is at {instance}",
  LOCKED: "The account is locked",
});

const FR = {
  "shop.hello": "Bonjour",
  "shop.greet": "Bonjour, {name}",
  "problems.NOT_FOUND": "Introuvable",
  "problems.NOT_FOUND_detail": "Rien à {instance}",
  "problems.LOCKED": "Le compte est verrouillé",
};

/** A French reader's request. */
const fr = { headers: { "accept-language": "fr" } };

const instances: I18n[] = [];
afterEach(() => {
  for (const each of instances.splice(0)) each.close();
});

function make(options: Parameters<typeof createI18n>[0] = {}): I18n {
  const i18n = createI18n({
    catalogues: [SHOP, PROBLEMS],
    locales: ["en", "fr", "pt-BR"],
    messages: {
      fr: FR,
      pt: { "shop.hello": "Olá" },
      "pt-BR": { "shop.bye": "Tchau" },
    },
    ...options,
  });
  instances.push(i18n);
  return i18n;
}

/** A router with the middleware and a route answering what the request carries. */
function app(i18n: I18n, cookie?: string): BunRouter {
  const router = new BunRouter();
  router.use(i18nMiddleware(i18n, cookie === undefined ? {} : { cookie }));
  router.get("/hello", (req: I18nRequest, res) => {
    res.json({
      locale: req.locale,
      text: req.t!(SHOP.greet, { name: "Ada" }),
      byKey: req.t!("shop.hello"),
      dir: req.text!.dir,
      locals: [res.locals.locale, typeof res.locals.t],
    });
  });
  return router;
}

describe("i18nMiddleware", () => {
  it("answers in the language the header asks for, with Content-Language and Vary", async () => {
    const response = await app(make()).fetch("/hello", {
      headers: { "accept-language": "fr-CA,fr;q=0.9,en;q=0.5" },
    });
    expect(await response.json()).toEqual({
      locale: "fr",
      text: "Bonjour, Ada",
      byKey: "Bonjour",
      dir: "ltr",
      locals: ["fr", "function"],
    });
    expect(response.headers.get("content-language")).toBe("fr");
    expect(response.headers.get("vary")).toBe("Accept-Language");
  });

  it("looks a key up along the locale's chain", async () => {
    const response = await app(make()).fetch("/hello", {
      headers: { "accept-language": "pt-BR" },
    });
    expect(await response.json()).toMatchObject({
      locale: "pt-BR",
      byKey: "Olá",
    });
  });

  it("lets a stored choice in the cookie win, when it is offered", async () => {
    const router = app(make(), "lang");
    const asked = (cookie: string) =>
      router
        .fetch("/hello", {
          headers: { "accept-language": "fr", cookie },
        })
        .then(async (r) => ({
          locale: ((await r.json()) as { locale: string }).locale,
          vary: r.headers.get("vary"),
        }));
    expect(await asked("lang=pt-br")).toEqual({
      locale: "pt-BR",
      vary: "Accept-Language, Cookie",
    });
    expect((await asked("lang=de")).locale).toBe("fr");
    expect((await asked("other=1")).locale).toBe("fr");
  });

  it("reads the header alone when cookie parsing is off, with a cookie named", async () => {
    // With `parseCookies: false`, `req.cookies` is undefined: the middleware
    // used to read a member of it and fail every request with a TypeError.
    const adapter = new BunHttpAdapter();
    adapter.requestOpts = { parseCookies: false };
    adapter.use(i18nMiddleware(make(), { cookie: "lang" }));
    adapter.get("/where", (req: I18nRequest, res) => {
      res.json({ locale: req.locale });
    });
    const response = await adapter.fetch("/where", {
      headers: { "accept-language": "fr", cookie: "lang=pt-br" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ locale: "fr" });
  });

  it("falls back, and adds no Vary with one locale offered", async () => {
    const one = createI18n({ catalogues: [SHOP] });
    instances.push(one);
    const response = await app(one).fetch("/hello", {
      headers: { "accept-language": "fr" },
    });
    expect(((await response.json()) as { locale: string }).locale).toBe("en");
    expect(response.headers.get("vary")).toBeNull();
    expect(response.headers.get("content-language")).toBe("en");
  });

  it("hands every request of a locale the same text, made once", async () => {
    const i18n = make();
    const seen: unknown[] = [];
    const router = new BunRouter();
    router.use(i18nMiddleware(i18n));
    router.get("/", (req: I18nRequest, res) => {
      seen.push(req.t, req.text);
      res.send("ok");
    });
    for (let i = 0; i < 2; i++) await router.fetch("/", fr);
    expect(seen[0]).toBe(seen[2]);
    expect(seen[1]).toBe(seen[3]);
    expect(seen[1]).toBe(i18n.forLocale("fr"));
  });

  it("refuses what is not an instance, and a bad cookie name", () => {
    expect(() => i18nMiddleware({} as I18n)).toThrow(
      "i18nMiddleware: i18n must be an instance createI18n() made",
    );
    expect(() => i18nMiddleware(make(), { cookie: "" })).toThrow(
      "i18nMiddleware: cookie must be a non-empty string",
    );
  });
});

describe("i18nRoutes", () => {
  function served(i18n: I18n, options?: Parameters<typeof i18nRoutes>[1]) {
    const router = new BunRouter();
    router.use("/i18n", i18nRoutes(i18n, options));
    router.use((_req, res) => {
      res.status(404).send("not here");
    });
    return router;
  }

  it("serves a locale's whole table, its chain merged and English left out", async () => {
    const router = served(make());
    const response = await router.fetch("/i18n/pt-BR.json");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("content-language")).toBe("pt-BR");
    expect(await response.json()).toEqual({
      "shop.hello": "Olá",
      "shop.bye": "Tchau",
    });
    expect(await (await router.fetch("/i18n/en.json")).json()).toEqual({});
  });

  it("revalidates with a strong ETag, and answers HEAD with the size", async () => {
    const router = served(make());
    const first = await router.fetch("/i18n/fr.json");
    const etag = first.headers.get("etag")!;
    const body = await first.text();
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const again = await router.fetch("/i18n/fr.json", {
      headers: { "if-none-match": `W/${etag}` },
    });
    expect(again.status).toBe(304);
    const head = await router.fetch("/i18n/fr.json", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(
      String(new TextEncoder().encode(body).byteLength),
    );
    expect(await head.text()).toBe("");
  });

  it("reads a tag in any case, and passes on what it does not serve", async () => {
    const router = served(make());
    expect((await router.fetch("/i18n/pt-br.json")).status).toBe(200);
    for (const path of ["/i18n/de.json", "/i18n/fr", "/i18n/x/fr.json"]) {
      expect((await router.fetch(path)).status, path).toBe(404);
    }
    expect(
      (await router.fetch("/i18n/fr.json", { method: "POST" })).status,
    ).toBe(404);
  });

  it("refuses with 403 when authorize says no", async () => {
    let allowed = false;
    const router = served(make(), {
      authorize: async () => allowed,
    });
    const refused = await router.fetch("/i18n/fr.json");
    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toBe(
      "application/problem+json; charset=utf-8",
    );
    expect(await refused.json()).toEqual({
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      code: "FORBIDDEN",
    });
    allowed = true;
    expect((await router.fetch("/i18n/fr.json")).status).toBe(200);
    expect(() => i18nRoutes(make(), { authorize: true as never })).toThrow(
      "i18nRoutes: authorize must be a function",
    );
  });

  it("waits for a source on the first request, and serves machine translations once they arrive", async () => {
    const i18n = make({
      locales: ["en", "de"],
      messages: { de: async () => ({ "shop.hello": "Hallo" }) },
      translate: fakeTranslator(),
      limits: { collectMs: 1 },
    });
    const router = served(i18n);
    const first = await router.fetch("/i18n/de.json");
    expect(await first.json()).toEqual({ "shop.hello": "Hallo" });
    await i18n.ready("de");
    const second = await router.fetch("/i18n/de.json", {
      headers: { "if-none-match": first.headers.get("etag")! },
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({
      "shop.hello": "Hallo",
      "shop.bye": "de: Goodbye",
      "problems.LOCKED": "de: The account is locked",
    });
  });
});

describe("translateProblems", () => {
  function problems(i18n: I18n, withMiddleware = true): BunRouter {
    const router = new BunRouter();
    if (withMiddleware) router.use(i18nMiddleware(i18n));
    router.use(translateProblems(i18n, PROBLEMS));
    router.get("/missing", (_req, res) => {
      res
        .status(404)
        .type("application/problem+json")
        .send(
          JSON.stringify({
            type: "about:blank",
            title: "Not found",
            status: 404,
            detail: "Nothing is at /missing",
            instance: "/missing",
            code: "NOT_FOUND",
          }),
        );
    });
    router.get("/locked", (_req, res) => {
      res.status(423).json({ error: "Locked", code: "LOCKED" });
    });
    router.get("/other", (_req, res) => {
      res.status(400).json({ error: "Bad", code: "SOMETHING_ELSE" });
    });
    router.get("/fine", (_req, res) => {
      res.json({ title: "A title", code: "NOT_FOUND" });
    });
    router.get("/text", (_req, res) => {
      res.status(404).send("Not found");
    });
    return router;
  }

  it("translates a problem's title and detail by its code, with its members as arguments", async () => {
    const response = await problems(make()).fetch("/missing", fr);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-language")).toBe("fr");
    expect(response.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(await response.json()).toEqual({
      type: "about:blank",
      title: "Introuvable",
      status: 404,
      detail: "Rien à /missing",
      instance: "/missing",
      code: "NOT_FOUND",
    });
  });

  it("translates `error` when there is no title, and reads the header without the middleware", async () => {
    const response = await problems(make(), false).fetch("/locked", fr);
    expect(await response.json()).toEqual({
      error: "Le compte est verrouillé",
      code: "LOCKED",
    });
  });

  it("leaves alone an unknown code, a success, a body that is not JSON and an English reader's answer", async () => {
    const router = problems(make());
    expect(await (await router.fetch("/other", fr)).json()).toEqual({
      error: "Bad",
      code: "SOMETHING_ELSE",
    });
    expect(await (await router.fetch("/fine", fr)).json()).toEqual({
      title: "A title",
      code: "NOT_FOUND",
    });
    expect(await (await router.fetch("/text", fr)).text()).toBe("Not found");
    expect(await (await router.fetch("/missing")).json()).toMatchObject({
      title: "Not found",
      detail: "Nothing is at /missing",
    });
  });

  it("translates what the adapter's error handling answers, with Content-Language, socket-free and served", async () => {
    const i18n = make();
    const adapter = new BunHttpAdapter();
    adapter.use(i18nMiddleware(i18n));
    adapter.use(translateProblems(i18n, PROBLEMS));
    adapter.get("/boom", () => {
      throw new Error("locked");
    });
    adapter.setErrorHandler((_error, _req, res, _next) => {
      res.status(423).json({ error: "Locked", code: "LOCKED" });
    });
    try {
      const socketFree = await adapter.fetch("/boom", fr);
      await adapter.listen(0);
      const served = await fetch(
        `http://127.0.0.1:${adapter.listeningPort}/boom`,
        fr,
      );
      for (const response of [socketFree, served]) {
        expect(response.status).toBe(423);
        // The adapter hands the transform the answer's body, so it is
        // translated before its headers go, and says its language.
        expect(response.headers.get("content-language")).toBe("fr");
        expect(await response.json()).toEqual({
          error: "Le compte est verrouillé",
          code: "LOCKED",
        });
      }
    } finally {
      await adapter.close();
    }
  });

  it("refuses a catalogue the instance does not have", () => {
    const other = defineMessages("other", { NOPE: "Nope" });
    expect(() => translateProblems(make(), other)).toThrow(
      'translateProblems: the catalogue "other" is not one of the instance\'s catalogues',
    );
    expect(() => translateProblems(make(), null as never)).toThrow(
      "translateProblems: catalogue must be one defineMessages() made",
    );
  });
});

describe("translateProblems: a problem's context and params", () => {
  const NAMED = defineMessages("named", {
    QUEUE_NOT_FOUND_detail: "No queue named {queue}",
    SERVICE_NOT_FOUND_detail: "No {kind} named {id} at {instance}",
  });

  function named(): BunRouter {
    const i18n = createI18n({
      catalogues: [NAMED],
      locales: ["en", "fr"],
      messages: {
        fr: {
          "named.QUEUE_NOT_FOUND_detail": "Aucune file nommée {queue}",
          "named.SERVICE_NOT_FOUND_detail":
            "Aucun {kind} nommé {id} à {instance}",
        },
      },
    });
    instances.push(i18n);
    const router = new BunRouter();
    router.use(translateProblems(i18n, NAMED));
    router.get("/queue", (_req, res) => {
      res.status(404).json({
        title: "Not Found",
        detail: "No queue named mail",
        code: "QUEUE_NOT_FOUND",
        context: { queue: "mail", limits: { max: 1 }, list: ["a"] },
      });
    });
    router.get("/service", (_req, res) => {
      res.status(404).json({
        detail: "No service named api",
        instance: "/top",
        code: "SERVICE_NOT_FOUND",
        params: { kind: "service", id: "api", instance: "/inner" },
      });
    });
    return router;
  }

  it("fills a detail from the values of `context`", async () => {
    const response = await named().fetch("/queue", fr);
    expect(await response.json()).toEqual({
      title: "Not Found",
      detail: "Aucune file nommée mail",
      code: "QUEUE_NOT_FOUND",
      context: { queue: "mail", limits: { max: 1 }, list: ["a"] },
    });
  });

  it("fills a detail from the values of `params`, a top-level member winning a clash", async () => {
    const response = await named().fetch("/service", fr);
    expect(await response.json()).toMatchObject({
      detail: "Aucun service nommé api à /top",
      params: { kind: "service", id: "api", instance: "/inner" },
    });
  });
});
