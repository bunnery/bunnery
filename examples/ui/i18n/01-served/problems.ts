/**
 * An API's errors in the reader's language, in headless Chrome. The API
 * answers in English with a stable `code`; the UI words each code itself,
 * under `jobs.problems.<CODE>`, and the host can change those words like
 * any other message, in English too. What the UI has no words for (the
 * API's own detail) stays the API's English, marked `lang="en"` and
 * `data-untranslated` so a screen reader reads it as English.
 *
 * ```bash
 * bun 01-served/problems.ts
 * ```
 *
 * Two failures, each shown in English, in English with the host's words,
 * and in French with the host's words:
 *
 * - **A queue that does not exist**: the API answers `QUEUE_NOT_FOUND` with
 *   a detail (`Queue "nope" was not found`). Under the screen's own heading
 *   the detail is the API's, marked as English in every language.
 * - **A proxy's bare `503`** in front of the queues list, with no body at
 *   all: in English the page shows the client's own English for it, marked;
 *   the host's `jobs.problems.HTTP` replaces it, in English and in French,
 *   and is not marked.
 */
import type { JobsUiMessageKey } from "@bunnery/ui/jobs/browser";
import type { UiMessages } from "@bunnery/ui";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import {
  chromeOrSkip,
  openView,
  waitForSelector,
} from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

const chromePath = chromeOrSkip();
title("an API's errors, worded by their code");

const jobs = new BunJobs({
  namespace: "i18n-problems-example",
  driver: new MemoryDriver(),
  logger: () => {},
});
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
  logger: () => {},
});

/** The host's words: French, and two English sentences changed. */
const words: UiMessages<JobsUiMessageKey> = {
  en: {
    "jobs.problems.HTTP": "The jobs server did not answer",
  },
  fr: {
    "jobs.queues.loadError": "Impossible de charger les files",
    "jobs.queue.loadError": "Impossible de charger la file {queue}",
    "jobs.problems.HTTP": "Le serveur des tâches n'a pas répondu",
  },
};

const uis = {
  english: jobsUi({
    api,
    basePath: "/admin/jobs-en",
    locale: "en",
    locales: ["en"],
    logger: () => {},
  }),
  worded: jobsUi({
    api,
    basePath: "/admin/jobs-worded",
    locale: "en",
    locales: ["en"],
    messages: { en: words.en },
    logger: () => {},
  }),
  french: jobsUi({
    api,
    basePath: "/admin/jobs-fr",
    locale: "fr",
    locales: ["en", "fr"],
    messages: { fr: words.fr },
    logger: () => {},
  }),
};

const app = new BunHttpAdapter(0, { logger: () => {} });
// A proxy in front of one route, answering a bare 503 with no problem body.
app.get("/admin/jobs-api/queues", (_req, res) => {
  void res.status(503).end();
});
app.use(api.basePath, api.router);
for (const ui of Object.values(uis)) app.use(ui.basePath, ui.router);
const server = await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${server.port}`;

const pageConsole: string[] = [];
const cleanup = async () => {
  await app.close();
  await api.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, cleanup);

/** What an error view shows: its heading, and each text under it with its language. */
interface Shown {
  page: string;
  heading: string;
  texts: { text: string; lang: string | null; untranslated: boolean }[];
}

/** Opens `path` and reads its error view. */
async function errorAt(path: string): Promise<Shown | null> {
  await view.navigate(`${origin}${path}`);
  const ok = await view.evaluate<boolean>(
    waitForSelector(".app-main .error-view"),
  );
  if (!ok) return null;
  return view.evaluate<Shown>(`(() => {
    const box = document.querySelector(".app-main .error-view");
    return {
      page: document.documentElement.lang,
      heading: box.querySelector(".error-view-title").textContent.trim(),
      texts: [...box.querySelectorAll(".error-view-detail, .error-view-detail *")]
        .filter((el) => el.children.length === 0 && el.textContent.trim() !== "")
        .map((el) => ({
          text: el.textContent.trim(),
          lang: el.closest("[lang]") === document.documentElement ? null : el.closest("[lang]").getAttribute("lang"),
          untranslated: el.closest("[data-untranslated]") !== null,
        })),
    };
  })()`);
}

try {
  /* ---------------------------------------------------------------- */
  step("a queue that does not exist: the API's detail, marked as English");

  const notFound = {
    english: await errorAt("/admin/jobs-en/queues/nope"),
    french: await errorAt("/admin/jobs-fr/queues/nope"),
  };
  show("English", notFound.english);
  show("French", notFound.french);
  const apiDetail = {
    text: 'Queue "nope" was not found',
    lang: "en",
    untranslated: true,
  };
  checkEqual(
    "English: the screen's heading",
    notFound.english?.heading,
    "Could not load the queue nope",
  );
  checkEqual("English: the API's detail, marked", notFound.english?.texts, [
    apiDetail,
  ]);
  checkEqual("French: the page is French", notFound.french?.page, "fr");
  checkEqual(
    "French: the host's heading",
    notFound.french?.heading,
    "Impossible de charger la file nope",
  );
  checkEqual(
    "French: the API's detail stays English, marked as English",
    notFound.french?.texts,
    [apiDetail],
  );

  /* ---------------------------------------------------------------- */
  step("a bare 503: worded by the UI, then by the host");

  const bare = {
    english: await errorAt("/admin/jobs-en/queues"),
    worded: await errorAt("/admin/jobs-worded/queues"),
    french: await errorAt("/admin/jobs-fr/queues"),
  };
  show("English", bare.english);
  show("English, the host's words", bare.worded);
  show("French", bare.french);
  checkEqual(
    "English: one text under the heading, the client's English, marked",
    bare.english?.texts.map(({ lang, untranslated }) => [lang, untranslated]),
    [["en", true]],
  );
  checkEqual(
    "English: the host's sentence in its place, not marked",
    bare.worded?.texts.map(({ text, untranslated }) => [text, untranslated]),
    [[words.en["jobs.problems.HTTP"], false]],
  );
  checkEqual(
    "French: the host's heading",
    bare.french?.heading,
    "Impossible de charger les files",
  );
  checkEqual(
    "French: the host's word for the code",
    bare.french?.texts.map(({ text, untranslated }) => [text, untranslated]),
    [[words.fr["jobs.problems.HTTP"], false]],
  );
  check(
    "no page error",
    !pageConsole.some((line) => line.startsWith("error")),
    pageConsole,
  );
} finally {
  view.close();
  await cleanup();
}
summary();
