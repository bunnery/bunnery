/**
 * What `shell`, `brand` and `sections` draw, in headless Chrome: the full
 * frame with your brand, the compact `"tabs"` bar, the screen alone with
 * `"none"`, a hidden section left out of the nav, and a bookmark to it
 * showing "Not available here" with your words for it. Skips itself
 * without Chrome. Each step is asserted.
 *
 * ```bash
 * bun 06-browser/frame-and-sections.ts
 * ```
 *
 * - `brand` comes first in the header or the bar, linking to `homeUrl`; its
 *   logo is decorative (`alt=""`), the name beside it its text.
 * - A section turned off is presentation, not access control: the API still
 *   decides what a caller may read.
 */
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { chromeOrSkip, openView, textOf } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Frame, brand and sections in a browser");

const chromePath = chromeOrSkip();

const jobs = new BunJobs({
  namespace: "examples-ui-frame",
  driver: new MemoryDriver(),
  publishEvents: true,
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
});
// A logo as an SVG data: URL, which every page's CSP allows.
const logo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="teal"/></svg>')}`;
const brand = { name: "Acme", logo, homeUrl: "https://acme.example" };

const full = jobsUi({
  api,
  basePath: "/full",
  brand,
  sections: { events: false },
  messages: {
    en: { "kit.section.unavailable.title": "Switched off on this page" },
  },
});
const tabs = jobsUi({ api, basePath: "/tabs", shell: "tabs", brand });
const bare = jobsUi({ api, basePath: "/bare", shell: "none", brand });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
for (const ui of [full, tabs, bare]) app.use(ui.basePath, ui.router);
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

/** Page-side: whether `selector` exists, after the app has drawn its first screen. */
const has = (selector: string) =>
  view.evaluate<boolean>(`new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      if (document.querySelector("h1")) return resolve(document.querySelector(${JSON.stringify(selector)}) !== null);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`);

try {
  /* ---------------------------------------------------------------- */
  step('"full": the header with your brand, and the side nav');

  await view.navigate(`${origin}/full/`);
  checkEqual(
    "the brand's name",
    await view.evaluate(textOf('[data-testid="brand"] .app-brand-name')),
    "Acme",
  );
  checkEqual(
    "it links to homeUrl",
    await view.evaluate<string | null>(
      `document.querySelector('[data-testid="brand"]')?.getAttribute("href") ?? null`,
    ),
    "https://acme.example/",
  );
  checkEqual(
    "its logo is decorative",
    await view.evaluate<string | null>(
      `document.querySelector(".app-brand-logo")?.getAttribute("alt") ?? null`,
    ),
    "",
  );
  checkEqual(
    "the page's title",
    await view.evaluate<string>("document.title"),
    "Jobs · Acme",
  );
  check("a side nav", await has(".app-nav"));
  const navLinks = await view.evaluate<string[]>(
    `[...document.querySelectorAll(".app-nav a")].map((link) => link.textContent.trim())`,
  );
  show("the nav", navLinks);
  check(
    "Events left out of the nav",
    !navLinks.includes("Events") && navLinks.includes("Queues"),
    navLinks,
  );

  /* ---------------------------------------------------------------- */
  step("A bookmark to the hidden section");

  await view.navigate(`${origin}/full/events`);
  const unavailable = await view.evaluate<string | null>(
    textOf('[data-testid="section-unavailable"]'),
  );
  show("the screen", unavailable);
  checkEqual(
    "headed by the section's name",
    await view.evaluate(textOf('[data-testid="section-unavailable"] h1')),
    "Events",
  );
  check(
    "your words for it",
    unavailable?.includes("Switched off on this page") ?? false,
    unavailable,
  );
  check(
    "the built-in description, the section named",
    unavailable?.includes("Events is turned off on this page") ?? false,
    unavailable,
  );

  /* ---------------------------------------------------------------- */
  step('"tabs": one compact bar of the sections');

  await view.navigate(`${origin}/tabs/`);
  check("the section tabs", await has('[data-testid="section-tabs"]'));
  check("no side nav", !(await has(".app-nav")));
  checkEqual(
    "the brand first in the bar",
    await view.evaluate(textOf('[data-testid="app-bar"] .app-brand-name')),
    "Acme",
  );

  /* ---------------------------------------------------------------- */
  step('"none": the screen alone');

  await view.navigate(`${origin}/bare/`);
  check("no side nav", !(await has(".app-nav")));
  check("no tabs", !(await has('[data-testid="section-tabs"]')));
  check(
    "no brand drawn: the host's frame carries its own",
    !(await has('[data-testid="brand"]')),
  );
  checkEqual(
    "the screen is still there",
    await view.evaluate(textOf("h1")),
    "Overview",
  );

  const errors = pageConsole.filter((line) => line.startsWith("error"));
  checkEqual("no errors in the page", errors, []);
} finally {
  view.close();
  await shutdown();
}

summary();
