/**
 * The jobs UI in the reader's language: `locale`, `fallbackLocale`,
 * `locales`, your own `messages` (typed keys, the shared `kit.` keys among
 * them), a language loaded by a source function, an app's `createI18n()`
 * instance, the test languages, and every refusal. Each step is asserted
 * against the page the UI serves; `in-the-browser.ts` shows the same text
 * drawn in Chrome.
 *
 * ```bash
 * bun 11-language/language.ts
 * ```
 *
 * - With `locale: "auto"` and more than one language offered, the page is
 *   answered in the language `Accept-Language` asks for (`fr-CA` finds
 *   `fr`), with `Vary: Accept-Language` so a cache keeps each apart. A fixed
 *   `locale` needs no `Vary`.
 * - The page carries your messages for its language only; another
 *   language's come from `<basePath>/i18n/<locale>.json` when the reader
 *   switches, behind the UI's own `authorize`.
 * - Every option is checked when `jobsUi()` is called: a bad tag, a key the
 *   UI does not have or a message whose arguments are not its English's
 *   throws a `ConfigError` naming the locale and the key.
 */
import type { JobsUiMessageKey, UiMessages } from "@bunnery/ui/jobs/browser";
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import type { JobsUiBaseOptions } from "@bunnery/ui/jobs";
import { checkMessages } from "@bunnery/ui/jobs/browser";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { parseShell } from "../shared/shell";

title("The jobs UI in the reader's language");

const CONFIG = { name: "ConfigError", code: "CONFIG" } as const;

const jobs = new BunJobs({
  namespace: "examples-ui-language",
  driver: new MemoryDriver(),
  publishEvents: true,
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
});

/** Your French for a few of the UI's keys; the type refuses a key it lacks. */
const french: UiMessages<JobsUiMessageKey> = {
  fr: {
    "jobs.overview.title": "Vue d’ensemble",
    "kit.pager.next": "Suivant",
    "kit.pager.previous": "Précédent",
    "kit.pager.rows":
      "{count, plural, one {# ligne} many {# de lignes} other {# lignes}}",
  },
};

/** Serves `options`' UI beside the API and answers its page for `headers`. */
async function page(
  options: JobsUiBaseOptions,
  headers: Record<string, string> = {},
) {
  const ui = jobsUi({ api, ...options });
  const app = new BunHttpAdapter();
  app.use(api.basePath, api.router);
  app.use(ui.basePath, ui.router);
  const response = await app.fetch(ui.basePath, { headers });
  const html = await response.text();
  return {
    app,
    ui,
    response,
    html: /<html[^>]*>/.exec(html)?.[0] ?? "",
    // Every page here is served with a language, so its config carries one.
    i18n: parseShell(html).config.i18n!,
  };
}

/* ------------------------------------------------------------------ */
step('locale: "auto" answers in the language the request asks for');

const auto = await page(
  { messages: french },
  { "accept-language": "fr-CA, en;q=0.5" },
);
checkEqual("fr-CA finds French", auto.i18n.locale, "fr");
checkEqual("<html> says so", auto.html, '<html lang="fr" dir="ltr">');
checkEqual(
  "Vary: Accept-Language",
  auto.response.headers.get("vary"),
  "Accept-Language",
);
checkEqual(
  "offered: English and each language of messages",
  auto.i18n.locales,
  ["en", "fr"],
);
checkEqual(
  "the page carries its own language's messages",
  auto.i18n.messages,
  french,
);

const english = await page({ messages: french }, { "accept-language": "de" });
checkEqual("a language not offered gets English", english.i18n.locale, "en");
checkEqual("and no French in the page", english.i18n.messages, {});

/* ------------------------------------------------------------------ */
step("Another language's messages, when the reader switches");

const table = await auto.app.fetch(`${auto.ui.basePath}/i18n/fr.json`);
checkEqual("its JSON", await table.json(), french.fr);
const guarded = jobsUi({ api, messages: french, authorize: () => false });
const guardedApp = new BunHttpAdapter();
guardedApp.use(guarded.basePath, guarded.router);
const refused = await guardedApp.fetch(`${guarded.basePath}/i18n/fr.json`);
checkEqual("behind the UI's authorize", refused.status, 403);

/* ------------------------------------------------------------------ */
step("A fixed locale, a fallback, and a right-to-left language");

const fixed = await page(
  { locale: "fr", messages: french },
  { "accept-language": "en" },
);
checkEqual("always French", fixed.i18n.locale, "fr");
checkEqual(
  "no Vary for one fixed language",
  fixed.response.headers.get("vary"),
  null,
);

const arabic = await page(
  {
    locales: ["en", "fr", "ar"],
    fallbackLocale: "fr",
    messages: { ...french, ar: { "jobs.overview.title": "نظرة عامة" } },
  },
  { "accept-language": "ar-EG" },
);
checkEqual(
  "Arabic reads right to left",
  arabic.html,
  '<html lang="ar" dir="rtl">',
);
checkEqual("the fallback before English", arabic.i18n.fallbackLocale, "fr");
check(
  "the fallback's messages travel with the page",
  JSON.stringify(arabic.i18n.messages).includes("Suivant"),
  arabic.i18n.messages,
);

/* ------------------------------------------------------------------ */
step("A source function, called before the first French page");

let loads = 0;
const loaded = await page(
  {
    messages: {
      fr: async () => {
        loads++;
        return { "jobs.overview.title": "Vue d’ensemble (chargée)" };
      },
    },
  },
  { "accept-language": "fr" },
);
checkEqual("loaded once", loads, 1);
checkEqual("its text is in the page", loaded.i18n.messages, {
  fr: { "jobs.overview.title": "Vue d’ensemble (chargée)" },
});

/* ------------------------------------------------------------------ */
step("The test languages: named in locales, or with dev: true");

const pseudo = await page(
  { locales: ["en", "en-XA", "ar-XB"] },
  { "accept-language": "ar-XB" },
);
checkEqual(
  "ar-XB is offered and right to left",
  pseudo.html,
  '<html lang="ar-XB" dir="rtl">',
);
const dev = await page({ dev: true });
check(
  "dev: true offers both",
  dev.i18n.locales.includes("en-XA") && dev.i18n.locales.includes("ar-XB"),
  dev.i18n.locales,
);

/* ------------------------------------------------------------------ */
step(
  "An app's createI18n() instance, with machine translation of the UI's text",
);

const appI18n = createI18n({
  locales: ["en", "nl"],
  translate: fakeTranslator(),
});
const withInstance = await page({ i18n: appI18n }, { "accept-language": "nl" });
checkEqual("its locales are offered", withInstance.i18n.locales, ["en", "nl"]);
await appI18n.ready("nl");
const translated = await page({ i18n: appI18n }, { "accept-language": "nl" });
const dutchTitle = (
  translated.i18n.messages as Record<string, Record<string, string>>
).nl?.["jobs.overview.title"];
show("the Overview's title in Dutch, machine-translated", dutchTitle);
checkEqual("the next page carries the translation", dutchTitle, "nl: Overview");
appI18n.close();

/* ------------------------------------------------------------------ */
step("checkMessages() in an app's own test");

checkEqual("your French is clean", checkMessages(french), []);
const problems = checkMessages({
  fr: {
    "jobs.overview.title": "Vue {name}",
    "kit.pager.rows": "{count, plural, one {# ligne}}",
  },
});
show("problems", problems);
checkEqual("two problems, one sentence each", problems.length, 2);

/* ------------------------------------------------------------------ */
step("Refusals, at jobsUi()");

await checkRejects(
  "a locale that is not a tag",
  () => jobsUi({ api, locale: "not a tag!" }),
  CONFIG,
);
await checkRejects(
  "a locale not among locales",
  () => jobsUi({ api, locale: "de", locales: ["en", "fr"] }),
  CONFIG,
);
await checkRejects(
  "a key the UI does not have",
  () => jobsUi({ api, messages: { fr: { "jobs.nothing": "x" } as never } }),
  { ...CONFIG, message: /jobs\.nothing/ },
);
await checkRejects(
  "ICU that does not parse",
  () => jobsUi({ api, messages: { fr: { "jobs.overview.title": "{oops" } } }),
  { ...CONFIG, message: /jobs\.overview\.title/ },
);
await checkRejects(
  "an argument the English does not have",
  () =>
    jobsUi({ api, messages: { fr: { "jobs.overview.title": "Vue {name}" } } }),
  { ...CONFIG, message: /fr/ },
);
await checkRejects(
  "JSON text that does not parse",
  () => jobsUi({ api, messages: { fr: "{ not json" as never } }),
  CONFIG,
);
await checkRejects(
  "an i18n createI18n() did not make",
  () => jobsUi({ api, i18n: {} as never }),
  CONFIG,
);
await checkRejects(
  "locales beside i18n",
  () => jobsUi({ api, i18n: createI18n({}), locales: ["en"] }),
  CONFIG,
);
await checkRejects(
  "a source function beside i18n",
  () =>
    jobsUi({ api, i18n: createI18n({}), messages: { fr: async () => ({}) } }),
  CONFIG,
);

await jobs.close();
summary();
