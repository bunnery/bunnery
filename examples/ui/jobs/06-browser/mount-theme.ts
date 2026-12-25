/**
 * A mounted jobs UI's colours: `mountJobsUi()`'s `theme` as an object,
 * `setTheme()` with one, a bad colour, a pair below WCAG AA, and a host
 * stylesheet setting the stable custom properties itself. Drives headless
 * Chrome; skips visibly without it.
 *
 * ```bash
 * bun 06-browser/mount-theme.ts
 * ```
 *
 * - The colours are set as custom properties on the UI's own
 *   `<div data-bun-ui="jobs">`, never on your page, for the scheme in
 *   effect.
 * - `setTheme()` takes the string form or an object.
 * - A colour that is not `#rgb`/`#rrggbb` throws a `TypeError` from
 *   `mountJobsUi()`; a text/background pair below AA is a console warning
 *   naming the pair, and the colours still apply (the palette is yours).
 * - Without `theme`, a stylesheet of yours may set `--accent` on
 *   `[data-bun-ui="jobs"]`, which the UI then draws with.
 */
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi, jobsUiMountTags } from "@bunnery/ui/jobs";
import { until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("A mounted UI's colours: theme objects, setTheme, refusals");

const chromePath = chromeOrSkip();

const jobs = new BunJobs({
  namespace: "examples-ui-mount-theme",
  driver: new MemoryDriver(),
});
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
});
const ui = jobsUi({ api, basePath: "/admin/jobs", logger: () => {} });
const tags = await jobsUiMountTags(ui);

/** A host page mounting the UI at its own path with `options` (JS source), after `css`. */
const page = (path: string, options: string, css = "") =>
  `<!doctype html><html lang="en"><head>${tags.html}<style>${css}</style></head>
<body><div id="jobs"></div><script type="module">
import { mountJobsUi } from ${JSON.stringify(tags.module.href)};
const config = ${JSON.stringify(ui.config)};
try {
  window.ui = mountJobsUi(document.getElementById("jobs"), { ...config, basePath: ${JSON.stringify(path)}, ${options} });
} catch (error) {
  window.refused = error.name + ": " + error.message;
}
</script></body></html>`;

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/themed", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/themed",
        `theme: { mode: "light", light: { accent: "#0f766e" }, dark: { accent: "#2dd4bf" } }`,
      ),
    ),
);
app.get("/bad-colour", (_req, res) =>
  res
    .type("html")
    .send(page("/bad-colour", `theme: { light: { accent: "teal" } }`)),
);
app.get("/low-contrast", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/low-contrast",
        `theme: { mode: "light", light: { accent: "#8ab4f8", accentContrast: "#ffffff" } }`,
      ),
    ),
);
app.get("/host-css", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/host-css",
        `theme: "light"`,
        `[data-bun-ui="jobs"] { --accent: #7c3aed; }`,
      ),
    ),
);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** The UI root's `--accent`, and the scheme it says it is in. */
const ROOT = `document.querySelector('[data-bun-ui="jobs"]')`;
const accent = () =>
  view.evaluate<string>(
    `getComputedStyle(${ROOT}).getPropertyValue("--accent").trim().toLowerCase()`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("theme: { mode, light, dark } on the mount");

  await view.navigate(`${origin}/themed`);
  check(
    "the UI is drawn",
    await until(view, `${ROOT}?.textContent.length > 0`),
  );
  checkEqual("the light accent, on the UI's root", await accent(), "#0f766e");
  checkEqual(
    "your page's own <html> is left alone",
    await view.evaluate<string>(
      `getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()`,
    ),
    "",
  );

  /* ---------------------------------------------------------------- */
  step("setTheme() with an object, and with a string");

  await view.evaluate(
    `window.ui.setTheme({ mode: "dark", dark: { accent: "#f59e0b" } })`,
  );
  check(
    "the dark scheme, your dark accent",
    await until(
      view,
      `getComputedStyle(${ROOT}).getPropertyValue("--accent").trim().toLowerCase() === "#f59e0b"`,
    ),
    await accent(),
  );
  await view.evaluate(`window.ui.setTheme("light")`);
  check(
    "the string form: back to the built-in light accent",
    await until(
      view,
      `getComputedStyle(${ROOT}).getPropertyValue("--accent").trim().toLowerCase() !== "#f59e0b"`,
    ),
    await accent(),
  );

  /* ---------------------------------------------------------------- */
  step("A bad colour, and a pair below AA");

  await view.navigate(`${origin}/bad-colour`);
  check(
    "mountJobsUi() throws a TypeError naming the token",
    await until(
      view,
      `window.refused?.startsWith("TypeError") && window.refused.includes("accent")`,
    ),
    await view.evaluate("window.refused"),
  );

  pageConsole.length = 0;
  await view.navigate(`${origin}/low-contrast`);
  await until(view, `${ROOT}?.textContent.length > 0`);
  // One warning per pair below AA: here the accent on each background, and
  // the button text on the accent.
  check(
    "a console warning naming the pair",
    pageConsole.some(
      (line) =>
        line.includes("accentContrast #ffffff on accent #8ab4f8") &&
        line.includes("below 4.5:1"),
    ),
    pageConsole,
  );
  checkEqual("and the colours still apply", await accent(), "#8ab4f8");

  /* ---------------------------------------------------------------- */
  step("Your stylesheet setting --accent on the UI's root");

  await view.navigate(`${origin}/host-css`);
  await until(view, `${ROOT}?.textContent.length > 0`);
  checkEqual("the UI draws with your --accent", await accent(), "#7c3aed");
  // Links are drawn in the accent, primary buttons filled with it.
  check(
    "a link or a primary button takes it",
    await until(
      view,
      `[...${ROOT}.querySelectorAll("a, .btn-primary")].some((e) => getComputedStyle(e).color === "rgb(124, 58, 237)" || getComputedStyle(e).backgroundColor === "rgb(124, 58, 237)")`,
    ),
    await view.evaluate(
      `[...${ROOT}.querySelectorAll("a, .btn-primary")].slice(0, 8).map((e) => [e.tagName, e.className, getComputedStyle(e).color, getComputedStyle(e).backgroundColor])`,
    ),
  );
} finally {
  view.close();
  await shutdown();
}

summary();
