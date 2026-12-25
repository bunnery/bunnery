/**
 * The jobs UI's language in a browser: the picker in its header, your
 * French drawn on the Overview, the choice remembered across a reload, a
 * right-to-left language mirroring the page, and a fixed `locale` with no
 * picker. Driven in headless Chrome; skips itself without one. Each step
 * is asserted.
 *
 * ```bash
 * bun 11-language/in-the-browser.ts
 * ```
 *
 * - The picker shows when more than one language is offered and `locale`
 *   is `"auto"`. Switching fetches the language's messages from
 *   `<basePath>/i18n/<locale>.json`, and the choice wins over
 *   `Accept-Language` on the next visit.
 * - `lang` and `dir` are set on the page's `<html>`.
 */
import type { JobsUiMessageKey, UiMessages } from "@bunnery/ui/jobs/browser";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { chromeOrSkip, openView, textOf } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The jobs UI's language in a browser");

const chromePath = chromeOrSkip();

const messages: UiMessages<JobsUiMessageKey> = {
  fr: { "jobs.overview.title": "Vue d’ensemble", "kit.locale.label": "Langue" },
  ar: { "jobs.overview.title": "نظرة عامة" },
};

const jobs = new BunJobs({
  namespace: "examples-ui-language-browser",
  driver: new MemoryDriver(),
  publishEvents: true,
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
});
const picking = jobsUi({
  api,
  basePath: "/jobs",
  messages,
  locales: ["en", "fr", "ar"],
});
const french = jobsUi({ api, basePath: "/jobs-fr", locale: "fr", messages });

const tables: string[] = [];
const app = new BunHttpAdapter();
app.use((req, _res, next) => {
  if (req.path.includes("/i18n/")) tables.push(req.path);
  next();
});
app.use(api.basePath, api.router);
app.use(picking.basePath, picking.router);
app.use(french.basePath, french.router);
api.websocket?.attach(app);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await api.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Picks `tag` in the header's language picker, as a reader would. */
async function pick(tag: string): Promise<boolean> {
  return view.evaluate<boolean>(`(() => {
    const select = document.querySelector(".locale-picker-select");
    if (!select) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(tag)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
}

/** Resolves once the Overview's heading reads `text`. */
async function headingIs(text: string): Promise<boolean> {
  return view.evaluate<boolean>(`new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      if (document.querySelector("h1")?.textContent.trim() === ${JSON.stringify(text)}) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`);
}

const html = () =>
  view.evaluate<string>(
    `document.documentElement.lang + "/" + document.documentElement.dir`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("The page in the browser's language, with a picker");

  await view.navigate(`${origin}/jobs/`);
  check(
    "the Overview in English",
    await headingIs("Overview"),
    await view.evaluate(textOf("h1")),
  );
  checkEqual(
    "the picker lists each language",
    await view.evaluate<string[]>(
      `[...document.querySelectorAll(".locale-picker-select option")].map((option) => option.value)`,
    ),
    ["en", "fr", "ar"],
  );

  /* ---------------------------------------------------------------- */
  step("Picking French: its messages fetched, the text redrawn");

  check("picked", await pick("fr"));
  check(
    "the Overview in French",
    await headingIs("Vue d’ensemble"),
    await view.evaluate(textOf("h1")),
  );
  checkEqual("<html> took French", await html(), "fr/ltr");
  check(
    "the messages came from /jobs/i18n/fr.json",
    tables.includes("/jobs/i18n/fr.json"),
    tables,
  );
  checkEqual(
    "the picker's own name is a message too",
    await view.evaluate<string | null>(
      `document.querySelector(".locale-picker-select")?.getAttribute("aria-label") ?? null`,
    ),
    "Langue",
  );

  await view.navigate(`${origin}/jobs/`);
  check(
    "a reload remembers the choice",
    await headingIs("Vue d’ensemble"),
    await view.evaluate(textOf("h1")),
  );

  /* ---------------------------------------------------------------- */
  step("Arabic mirrors the page");

  check("picked", await pick("ar"));
  check(
    "the Overview in Arabic",
    await headingIs("نظرة عامة"),
    await view.evaluate(textOf("h1")),
  );
  checkEqual("<html> is right to left", await html(), "ar/rtl");

  /* ---------------------------------------------------------------- */
  step("A fixed locale: French, and no picker");

  await view.navigate(`${origin}/jobs-fr/`);
  check(
    "the Overview in French",
    await headingIs("Vue d’ensemble"),
    await view.evaluate(textOf("h1")),
  );
  checkEqual(
    "no picker",
    await view.evaluate<boolean>(
      `document.querySelector(".locale-picker-select") === null`,
    ),
    true,
  );
  const errors = pageConsole.filter((line) => line.startsWith("error"));
  show("page errors", errors);
  checkEqual("no errors in the page", errors, []);
} finally {
  view.close();
  await shutdown();
}

summary();
