/**
 * A served UI in several languages, over HTTP: the host translates one
 * string into French, adds a language the UI has no translation for
 * (German, by the host's own words), and changes one English sentence; the
 * page answers each reader in their language. Then each refusal a host
 * meets when its words are wrong.
 *
 * ```bash
 * bun 01-served/languages.ts
 * ```
 *
 * - **`locales`** lists what is offered; the reader's `Accept-Language`
 *   picks one (`fr-CA` finds `fr`), anything else gets `fallbackLocale`
 *   (English by default).
 * - **`messages`** holds the host's words, by language and key. A key left
 *   out falls back to the built-in text, so one translated string still
 *   gives a whole page.
 * - **The page** is answered in the chosen language (`<html lang dir>`)
 *   with `Vary: Accept-Language`, and serves each language's words at
 *   `<basePath>/i18n/<locale>.json` for a reader who switches.
 * - **`locale`** fixes one language: no negotiation, no `Vary`.
 * - **Checked at start**: an unknown key, a message that is not ICU, one
 *   that names an argument its English lacks, a tag that is not a language
 *   and a `locale` outside `locales` each throw `ConfigError`, naming what
 *   is wrong; `checkMessages()` lists the same problems for a test.
 */
import type { JobsUiMessageKey } from "@bunnery/ui/jobs/browser";
import type { UiMessages } from "@bunnery/ui";
import type { JobsUiOptions } from "@bunnery/ui/jobs";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { checkMessages } from "@bunnery/ui/jobs/browser";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("a served UI in English, French and the host's own German");

const jobs = new BunJobs({
  namespace: "i18n-example",
  driver: new MemoryDriver(),
  logger: () => {},
});
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
  logger: () => {},
});

const messages: UiMessages<JobsUiMessageKey> = {
  // One string translated: the rest of the French page is English.
  fr: { "jobs.queues.title": "Files d'attente" },
  // A language with no built-in translation, added by the host.
  de: {
    "jobs.queues.title": "Warteschlangen",
    "kit.error.retry": "Erneut versuchen",
    // An API problem is worded by its code.
    "jobs.problems.QUEUE_NOT_FOUND": "Warteschlange nicht gefunden",
  },
  // English changed the same way.
  en: { "jobs.problems.QUEUE_NOT_FOUND": "No such queue" },
};

const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  locales: ["en", "fr", "de"],
  messages,
  logger: () => {},
});
const fixed = jobsUi({
  api,
  basePath: "/admin/jobs-fr",
  locale: "fr",
  locales: ["en", "fr"],
  messages: { fr: messages.fr },
  logger: () => {},
});

const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.use(fixed.basePath, fixed.router);
const server = await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${server.port}`;

/** The page's `<html>` tag and its `Vary` for `language`. */
async function pageFor(
  path: string,
  language?: string,
): Promise<{ html: string | undefined; vary: string | null }> {
  const response = await fetch(`${origin}${path}`, {
    headers: language === undefined ? {} : { "accept-language": language },
  });
  const html = await response.text();
  return {
    html: /<html[^>]*>/.exec(html)?.[0],
    vary: response.headers.get("vary"),
  };
}

/* ------------------------------------------------------------------ */
step("each reader gets their language");

for (const [language, expected] of [
  ["fr-CA,fr;q=0.9", '<html lang="fr" dir="ltr">'],
  ["de-AT", '<html lang="de" dir="ltr">'],
  ["ja", '<html lang="en" dir="ltr">'],
] as const) {
  const page = await pageFor("/admin/jobs", language);
  show(`Accept-Language: ${language}`, page.html);
  checkEqual(`${language}: ${expected}`, page.html, expected);
  checkEqual(`${language}: varies by language`, page.vary, "Accept-Language");
}

/* ------------------------------------------------------------------ */
step("the words a reader who switches fetches");

const german = await fetch(`${origin}/admin/jobs/i18n/de.json`);
const germanWords = (await german.json()) as Record<string, string>;
show("/admin/jobs/i18n/de.json", germanWords);
checkEqual("200", german.status, 200);
checkEqual("the host's German, as given", germanWords, messages.de);
const english = (await (
  await fetch(`${origin}/admin/jobs/i18n/en.json`)
).json()) as Record<string, string>;
checkEqual("the changed English sentence", english, messages.en);
checkEqual(
  "a language not offered has none",
  (await fetch(`${origin}/admin/jobs/i18n/ja.json`)).status,
  404,
);

/* ------------------------------------------------------------------ */
step("a fixed language");

const fixedPage = await pageFor("/admin/jobs-fr", "de");
checkEqual(
  "French whatever the reader asks",
  fixedPage.html,
  '<html lang="fr" dir="ltr">',
);
checkEqual("no Vary: nothing is negotiated", fixedPage.vary, null);

/* ------------------------------------------------------------------ */
step("checked before it serves a page");

checkEqual("checkMessages: these words are sound", checkMessages(messages), []);

const wrong = {
  fr: { "jobs.queues.titel": "Files" },
} as unknown as UiMessages<JobsUiMessageKey>;
const problems = checkMessages(wrong);
show("checkMessages on a mistyped key", problems);
check(
  "checkMessages names the mistyped key",
  problems.length === 1 && problems[0].includes("jobs.queues.titel"),
  problems,
);

/** The language options under test, the rest of the UI's held fixed. */
type LanguageOptions = Pick<JobsUiOptions, "locale" | "locales" | "messages">;

const refused = (options: LanguageOptions) => () =>
  jobsUi({ api, basePath: "/refused", logger: () => {}, ...options });

await checkRejects("an unknown key", refused({ messages: wrong }), {
  name: "ConfigError",
  message: /jobs\.queues\.titel/,
});
await checkRejects(
  "a message that is not ICU",
  refused({ messages: { fr: { "jobs.queues.title": "Files {" } } }),
  { name: "ConfigError", message: /jobs\.queues\.title/ },
);
await checkRejects(
  "an argument the English message lacks",
  refused({ messages: { fr: { "jobs.queues.title": "Files de {owner}" } } }),
  { name: "ConfigError", message: /owner/ },
);
await checkRejects(
  "a tag that is not a language",
  refused({ locales: ["en", "not a tag"] }),
  { name: "ConfigError", message: /not a tag/ },
);
await checkRejects(
  "a locale outside locales",
  refused({ locale: "fr", locales: ["en", "de"] }),
  { name: "ConfigError", message: /fr/ },
);

await app.close();
await api.close();
await jobs.close();
summary();
