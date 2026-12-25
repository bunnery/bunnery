/**
 * Languages in a Nest app: `I18nModule` chooses each request's language from
 * a cookie and `Accept-Language`, `@Locale()` and `@Text()` hand it to a
 * handler, `problems` translates error answers by their `code`, and
 * `@InjectI18n()` gives the instance to code outside a request. Each step is
 * asserted.
 *
 * ```bash
 * bun 18-i18n/i18n-module.ts   # from examples/nest
 * ```
 *
 * - It is @bunnery/i18n's own middleware, so every answer carries
 *   `Content-Language` and `Vary` (with `Cookie` when the option is set).
 * - `forRootAsync()` takes its options from the app's own providers.
 * - `@Locale()` on a request the module never saw (no `I18nModule` in the
 *   app) throws a `TypeError`: a `500`.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { INestApplication, Type } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { AppModule } from "./modules/app/app.module";
import { AsyncAppModule } from "./modules/app/async-app.module";
import { MailService } from "./modules/mail/mail.service";
import { PlainModule } from "./modules/plain/plain.module";

title("Languages in a Nest app");

/** Starts `module` on port 0 and answers its base URL. */
async function start(
  module: Type,
): Promise<{ app: INestApplication; url: string }> {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, { logger: false });
  await app.listen(0);
  return { app, url: `http://127.0.0.1:${adapter.listeningPort}` };
}

const { app, url } = await start(AppModule);

try {
  /* ---------------------------------------------------------------- */
  step("@Locale() and @Text() from the header, then the cookie");

  const french = await fetch(`${url}/basket`, {
    headers: { "accept-language": "fr-CA, en;q=0.5" },
  });
  checkEqual("fr-CA finds French", await french.json(), {
    locale: "fr",
    items: "2 articles",
  });
  checkEqual("Content-Language", french.headers.get("content-language"), "fr");
  const vary = french.headers.get("vary") ?? "";
  check(
    "Vary names the header and the cookie",
    /accept-language/i.test(vary) && /cookie/i.test(vary),
    vary,
  );

  const stored = await fetch(`${url}/basket`, {
    headers: { "accept-language": "fr", cookie: "lang=en" },
  });
  checkEqual("the cookie wins over the header", await stored.json(), {
    locale: "en",
    items: "2 items",
  });

  /* ---------------------------------------------------------------- */
  step("problems: an exception's answer, translated by its code");

  const missing = await fetch(`${url}/basket/42`, {
    headers: { "accept-language": "fr" },
  });
  checkEqual("Nest's 404", missing.status, 404);
  const problem = (await missing.json()) as Record<string, string>;
  checkEqual("its title in French", problem.title, "Panier introuvable");
  checkEqual(
    "its detail, the instance as the argument",
    problem.detail,
    "Aucun panier à /basket/42",
  );
  checkEqual("its code kept", problem.code, "BASKET_NOT_FOUND");
  const english = (await (await fetch(`${url}/basket/42`)).json()) as Record<
    string,
    string
  >;
  checkEqual(
    "in English without a language asked",
    english.title,
    "Basket not found",
  );

  /* ---------------------------------------------------------------- */
  step("@InjectI18n() outside a request, waiting for the language");

  const mail = app.get(MailService);
  checkEqual(
    "German loaded before the subject is written",
    await mail.shippedSubject("A-17", "de"),
    "Bestellung A-17 wurde versandt",
  );
  checkEqual(
    "English",
    await mail.shippedSubject("A-17", "en"),
    "Order A-17 has shipped",
  );
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("forRootAsync(): the cookie's name from the app's own settings");

const asynchronous = await start(AsyncAppModule);
try {
  const answer = await fetch(`${asynchronous.url}/basket`, {
    headers: { "accept-language": "en", cookie: "site-lang=fr" },
  });
  checkEqual("the injected cookie name is read", await answer.json(), {
    locale: "fr",
    items: "2 articles",
  });
} finally {
  await asynchronous.app.close();
}

/* ------------------------------------------------------------------ */
step("@Locale() without the module: a 500");

const plain = await start(PlainModule);
try {
  const answer = await fetch(`${plain.url}/basket`);
  checkEqual("a TypeError, answered as a 500", answer.status, 500);
} finally {
  await plain.app.close();
}

summary();
