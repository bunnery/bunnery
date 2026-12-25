/**
 * The jobs UI inside the host's own React app, in the host's languages, in
 * headless Chrome: `browser/host-app.tsx` renders `<JobsConsole>` with the
 * host's React, beside a language menu of the host's own, and passes the
 * chosen language as `locale`. This bundles that file with `Bun.build`,
 * serves it beside the API, and switches the menu.
 *
 * ```bash
 * bun 03-embed/embed-languages.ts
 * ```
 *
 * - **The embed takes the mount's language options as props** (`locale`,
 *   `locales`, `messages`, `fallbackLocale`, `i18n`, `localeSource`);
 *   `locales` and `messages` are read when it mounts.
 * - **A new `locale` prop switches it**, as a mount's `setLocale()` does,
 *   in one render.
 * - **`lang` and `dir` go on its own `<div data-bun-ui="jobs">`**, never on
 *   the host's `<html>`: `ar-XB` turns the UI right to left and leaves the
 *   host's header as it was.
 * - **The host's side menu follows**: `onSectionLabels` gives it each
 *   section's name as the UI shows it, again on every switch.
 */
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi, jobsUiMountTags } from "@bunnery/ui/jobs";
import {
  chromeOrSkip,
  openView,
  waitForSelector,
} from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

const chromePath = chromeOrSkip();
title("the jobs UI inside the host's React app, in its languages");

/* ------------------------------------------------------------------ */
step("bundle the host's app, with its React and the UI's source");

const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "browser", "host-app.tsx")],
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
check("the host's app bundles", built.success, built.logs);
const files = new Map<string, { type: string; body: string }>();
for (const output of built.outputs) {
  const name = output.path.replace(/^\.\//, "");
  files.set(`/app/${name}`, { type: output.type, body: await output.text() });
}
const script = [...files.keys()].find((name) => name.endsWith(".js"));
show("built", [...files.keys()]);
check(
  "a script, and no stylesheet of the UI's own",
  script !== undefined && files.size === 1,
);

const jobs = new BunJobs({
  namespace: "i18n-embed-example",
  driver: new MemoryDriver(),
  logger: () => {},
});
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
  logger: () => {},
});

// The UI's own server, here only for its mount stylesheet.
const ui = jobsUi({ api, basePath: "/ui/jobs", logger: () => {} });
const styles = (await jobsUiMountTags(ui)).stylesheets
  .map(
    (sheet) =>
      `<link rel="stylesheet" href="${sheet.href}" integrity="${sheet.integrity}">`,
  )
  .join("");

const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/app/:file", (req, res) => {
  const file = files.get(req.path);
  if (file === undefined) {
    res.status(404).send("not found");
    return;
  }
  res.setHeader("Content-Type", file.type);
  res.send(file.body);
});
app.get("/admin/jobs/*", (_req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:",
  );
  res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Acme admin</title>${styles}</head>
<body><div id="root"></div><script type="module" src="${script}"></script></body>
</html>`);
});
const server = await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${server.port}`;

const pageConsole: string[] = [];
const cleanup = async () => {
  await app.close();
  await api.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, cleanup);

/** Page-side: resolves once `condition` holds, `false` after 15 s. */
function until(condition: string): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      let ok = false;
      try { ok = Boolean(${condition}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`;
}

/** Page-side: resolves once the UI's screen title reads `text`. */
function titleIs(text: string): string {
  return until(
    `document.querySelector("[data-bun-ui] h1")?.textContent.trim() === ${JSON.stringify(text)}`,
  );
}

/** Page-side: the host's menu chooses `tag`, as a person picking it does. */
function choose(tag: string): string {
  return `(() => {
    const select = document.getElementById("host-language");
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    set.call(select, ${JSON.stringify(tag)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`;
}

/** Page-side: resolves once the host's menu names the queues `text`. */
function menuSays(text: string): string {
  return until(
    `document.querySelector('#host-menu [data-section="queues"]')?.textContent === ${JSON.stringify(text)}`,
  );
}

/** The UI's root and the host's `<html>`. */
const FACTS = `(() => {
  const root = document.querySelector("[data-bun-ui]");
  return [root.getAttribute("lang"), root.getAttribute("dir"), document.documentElement.getAttribute("lang"), document.documentElement.getAttribute("dir")];
})()`;

try {
  /* ---------------------------------------------------------------- */
  step("rendered in the host's German");

  await view.navigate(`${origin}/admin/jobs/queues`);
  check(
    "the UI draws its screen in the host's app",
    await view.evaluate<boolean>(waitForSelector("[data-bun-ui] h1")),
    pageConsole,
  );
  check(
    "the queues screen in the host's German",
    await view.evaluate<boolean>(titleIs("Warteschlangen")),
  );
  checkEqual(
    "lang and dir on the UI's root, not the host's",
    await view.evaluate<(string | null)[]>(FACTS),
    ["de", "ltr", "en", null],
  );
  check(
    "the host's side menu names the queues as the UI does",
    await view.evaluate<boolean>(menuSays("Warteschlangen")),
  );

  /* ---------------------------------------------------------------- */
  step("the host's menu switches it through the locale prop");

  await view.evaluate(choose("fr"));
  check(
    "French, one string translated",
    await view.evaluate<boolean>(titleIs("Files d'attente")),
  );
  check(
    "the host's side menu in French too",
    await view.evaluate<boolean>(menuSays("Files d'attente")),
  );
  await view.evaluate(choose("ar-XB"));
  check(
    "ar-XB: the UI turns right to left",
    await view.evaluate<boolean>(
      until(
        `document.querySelector("[data-bun-ui]").getAttribute("dir") === "rtl"`,
      ),
    ),
  );
  checkEqual(
    "the host's page stays left to right",
    await view.evaluate<(string | null)[]>(FACTS),
    ["ar-XB", "rtl", "en", null],
  );
  await view.evaluate(choose("en"));
  check("and back to English", await view.evaluate<boolean>(titleIs("Queues")));
  check(
    "the host's side menu back in English",
    await view.evaluate<boolean>(menuSays("Queues")),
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
