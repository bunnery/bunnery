/**
 * The docs viewer in the reader's language: `docsUi()`'s `locale`,
 * `fallbackLocale`, `locales` and `messages` (the viewer's keys are under
 * `docs.`), the same four options on @bunnery/common's `docsRouter`
 * `"self-hosted"` viewer, and the refusals. Each step is asserted against
 * the page the viewer serves.
 *
 * ```bash
 * bun 02-language/language.ts
 * ```
 *
 * - With `locale: "auto"` and more than one language offered, the page is
 *   answered in the language `Accept-Language` asks for, with
 *   `Vary: Accept-Language`; the page carries that language's messages
 *   only, and another language's come from `<basePath>/i18n/<locale>.json`.
 * - `messages` is checked when `docsUi()` is called: a key the viewer does
 *   not have, or a message using an argument its English lacks, is a
 *   `ConfigError` naming the locale and the key.
 */
import { BunRouter } from "@bunnery/common";
import type { OpenApiDocument } from "@bunnery/common/lib/docs";
import { docsRouter } from "@bunnery/common/lib/docs";
import { docsUi } from "@bunnery/ui/docs";
import type { DocsUiMessageKey, UiMessages } from "@bunnery/ui/docs/browser";
import {
  checkMessages,
  DOCS_UI_CONFIG_ELEMENT_ID,
} from "@bunnery/ui/docs/browser";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { step, title } from "../../jobs/shared/console";

title("The docs viewer in the reader's language");

const CONFIG = { name: "ConfigError" } as const;

const shopDocument: OpenApiDocument = {
  openapi: "3.1.2",
  info: { title: "Shop API", version: "1.0.0" },
  paths: {
    "/orders": {
      get: {
        summary: "List orders",
        responses: { 200: { description: "OK" } },
      },
    },
  },
};

/** Your French for a few of the viewer's keys; the type refuses a key it lacks. */
const french: UiMessages<DocsUiMessageKey> = {
  fr: {
    "docs.http.sidebar.count":
      "{count, plural, one {# opération} many {# d’opérations} other {# opérations}}",
    "docs.http.tryIt.send": "Envoyer {method}",
    "docs.schema.required": "obligatoire",
  },
};

/** What the viewer's page says about its language. */
interface PageLanguage {
  locale: string;
  locales: string[];
  dir: string;
  messages: Record<string, Record<string, string>>;
}

/** Answers `path` from `router` and reads the page's `<html>` and language. */
async function page(
  router: { fetch: BunRouter["fetch"] },
  path: string,
  headers: Record<string, string> = {},
) {
  const response = await router.fetch(path, { headers });
  const html = await response.text();
  const config = new RegExp(
    `<script type="application/json" id="${DOCS_UI_CONFIG_ELEMENT_ID}"[^>]*>([\\s\\S]*?)</script>`,
  ).exec(html)?.[1];
  if (config === undefined) throw new Error(`${path}: not a viewer page`);
  const parsed = JSON.parse(config) as { i18n: PageLanguage };
  return {
    response,
    html: /<html[^>]*>/.exec(html)?.[0] ?? "",
    i18n: parsed.i18n,
  };
}

/* ------------------------------------------------------------------ */
step('docsUi({ locale: "auto", messages }) answers in the asked language');

const ui = docsUi({
  document: () => shopDocument,
  basePath: "/docs",
  csrfHeader: false,
  messages: french,
});
const app = new BunRouter();
app.use(ui.basePath, ui.router);

const fr = await page(app, "/docs", { "accept-language": "fr-CA, en;q=0.5" });
checkEqual("fr-CA finds French", fr.i18n.locale, "fr");
checkEqual("<html> says so", fr.html, '<html lang="fr" dir="ltr">');
checkEqual(
  "Vary: Accept-Language",
  fr.response.headers.get("vary"),
  "Accept-Language",
);
check(
  "offered: English and French",
  fr.i18n.locales.includes("en") && fr.i18n.locales.includes("fr"),
  fr.i18n.locales,
);
checkEqual(
  "the page carries French",
  fr.i18n.messages.fr?.["docs.http.tryIt.send"],
  "Envoyer {method}",
);

const en = await page(app, "/docs", { "accept-language": "de" });
checkEqual("a language not offered gets English", en.i18n.locale, "en");
checkEqual("and no French in it", en.i18n.messages.fr, undefined);

const table = await app.fetch("/docs/i18n/fr.json");
checkEqual("the switch's JSON: <basePath>/i18n/fr.json", table.status, 200);
checkEqual(
  "holds your French",
  ((await table.json()) as Record<string, string>)["docs.schema.required"],
  "obligatoire",
);
checkEqual(
  "a language not offered: 404",
  (await app.fetch("/docs/i18n/de.json")).status,
  404,
);

/* ------------------------------------------------------------------ */
step("A fixed locale, a right-to-left one, and checkMessages()");

const fixed = docsUi({
  document: () => shopDocument,
  basePath: "/docs",
  csrfHeader: false,
  locale: "ar",
  messages: { ar: { "docs.schema.required": "مطلوب" } },
});
const fixedApp = new BunRouter();
fixedApp.use(fixed.basePath, fixed.router);
const ar = await page(fixedApp, "/docs", { "accept-language": "fr" });
checkEqual("always Arabic", ar.i18n.locale, "ar");
checkEqual("right to left", ar.html, '<html lang="ar" dir="rtl">');
checkEqual(
  "no Vary for one fixed language",
  ar.response.headers.get("vary"),
  null,
);

const problems = checkMessages({
  fr: { "docs.http.tryIt.send": "Envoyer {verb}" },
});
check(
  "checkMessages() finds an argument the English lacks, in an app's own test",
  problems.length > 0 &&
    JSON.stringify(problems).includes("docs.http.tryIt.send"),
  problems,
);
checkEqual("and passes your French", checkMessages(french), []);

/* ------------------------------------------------------------------ */
step('docsRouter({ viewer: { name: "self-hosted", locale, messages } })');

const hosted = new BunRouter();
hosted.use(
  "/reference",
  docsRouter({
    openapi: () => shopDocument,
    viewer: {
      openapi: { name: "self-hosted", locale: "fr", messages: french },
    },
  }),
);
const hostedPage = await page(hosted, "/reference", {
  "accept-language": "en",
});
checkEqual("the self-hosted viewer is French", hostedPage.i18n.locale, "fr");
checkEqual(
  "with your messages",
  hostedPage.i18n.messages.fr?.["docs.schema.required"],
  "obligatoire",
);

/* ------------------------------------------------------------------ */
step("Refusals, when docsUi() is called");

const make = (options: Omit<Parameters<typeof docsUi>[0], "document">) =>
  docsUi({ document: () => shopDocument, csrfHeader: false, ...options });
await checkRejects("a bad tag", () => make({ locale: "not a tag!" }), {
  ...CONFIG,
  message: /locale must be "auto" or a BCP 47 language tag/,
});
await checkRejects(
  "a key the viewer does not have",
  () => make({ messages: { fr: { "docs.nope": "Non" } as never } }),
  { ...CONFIG, message: /docs\.nope/ },
);
await checkRejects(
  "an argument the English does not have",
  () =>
    make({ messages: { fr: { "docs.http.tryIt.send": "Envoyer {verb}" } } }),
  { ...CONFIG, message: /docs\.http\.tryIt\.send/ },
);
await checkRejects(
  "a fixed locale not among locales",
  () => make({ locale: "fr", locales: ["en"] }),
  { ...CONFIG, message: /fr/ },
);

summary();
