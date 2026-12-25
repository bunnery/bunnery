/**
 * A mounted UI in the host's languages, in headless Chrome: a host page
 * mounts the jobs UI with `mountJobsUi`, adds German by its own words,
 * translates one French string, and switches between them with
 * `setLocale()`. The host owns the page: the UI sets `lang` and `dir` on its
 * own element and never on the host's `<html>`.
 *
 * ```bash
 * bun 02-mount/mount-languages.ts
 * ```
 *
 * - **The mount takes the served UI's language options** (`locale`,
 *   `locales`, `messages`, `fallbackLocale`), beside `localeSource` for
 *   `"auto"`: here the host fixes German.
 * - **`ui.setLocale(tag)`** switches at run time: the language loads first,
 *   the old text stays meanwhile, and the switch is one render.
 * - **Right to left**: `ar-XB`, the built-in test language, gives the
 *   mount's element `dir="rtl"`, while the host's `<html>` keeps its own.
 * - **Checked when it mounts**: a tag that is not a language throws a
 *   `TypeError`, naming the option.
 */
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
title("a mounted UI in the host's languages");

const jobs = new BunJobs({
  namespace: "i18n-mount-example",
  driver: new MemoryDriver(),
  logger: () => {},
});
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
  logger: () => {},
});
// The UI's own server, for its mount module and assets.
const ui = jobsUi({ api, basePath: "/ui/jobs", logger: () => {} });
const tags = await jobsUiMountTags(ui);

/** What the host passes to `mountJobsUi`. */
const mountOptions = {
  ...ui.config,
  basePath: "/admin/jobs",
  locale: "de",
  locales: ["en", "de", "fr", "ar-XB"],
  messages: {
    de: { "jobs.queues.title": "Warteschlangen" },
    fr: { "jobs.queues.title": "Files d'attente" },
  },
};

const script = `
import { mountJobsUi } from ${JSON.stringify(tags.module.href)};
const options = JSON.parse(document.getElementById("host-config").textContent);
window.ui = mountJobsUi(document.getElementById("content"), options);
window.refused = (() => {
  try {
    mountJobsUi(document.createElement("div"), { ...options, locales: ["en", "not a tag"] });
    return null;
  } catch (error) {
    return error.name + ": " + error.message;
  }
})();
`;

const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/admin/jobs/*", (_req, res) => {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; img-src 'self' data:`,
  );
  res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Acme admin</title>${tags.html}</head>
<body>
<header><p>Acme admin</p></header>
<div id="content"></div>
<script type="application/json" id="host-config">${JSON.stringify(mountOptions).replaceAll("<", "\\u003c")}</script>
<script type="module" nonce="${nonce}">${script}</script>
</body>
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

/** The mount's element, the host's `<html>`, and the screen's title. */
const FACTS = `(() => {
  const root = document.querySelector("[data-bun-ui]");
  return {
    lang: root.getAttribute("lang"),
    dir: root.getAttribute("dir"),
    hostLang: document.documentElement.getAttribute("lang"),
    hostDir: document.documentElement.getAttribute("dir"),
    title: root.querySelector("h1")?.textContent.trim() ?? null,
  };
})()`;

/** What {@link FACTS} returns. */
interface Facts {
  lang: string | null;
  dir: string | null;
  hostLang: string | null;
  hostDir: string | null;
  title: string | null;
}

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

/** Page-side: resolves once the screen's title reads `text`. */
function titleIs(text: string): string {
  return until(
    `document.querySelector("[data-bun-ui] h1")?.textContent.trim() === ${JSON.stringify(text)}`,
  );
}

try {
  /* ---------------------------------------------------------------- */
  step("mounted in the host's German");

  await view.navigate(`${origin}/admin/jobs/queues`);
  check(
    "the mount draws its screen",
    await view.evaluate<boolean>(waitForSelector("[data-bun-ui] h1")),
    pageConsole,
  );
  check(
    "the queues screen in the host's German",
    await view.evaluate<boolean>(titleIs("Warteschlangen")),
  );
  const german = await view.evaluate<Facts>(FACTS);
  show("facts", german);
  checkEqual("lang and dir on the mount's element, not the host's", german, {
    lang: "de",
    dir: "ltr",
    hostLang: "en",
    hostDir: null,
    title: "Warteschlangen",
  });

  /* ---------------------------------------------------------------- */
  step("setLocale() switches it");

  await view.evaluate(`window.ui.setLocale("fr")`);
  check(
    "French, one string translated",
    await view.evaluate<boolean>(titleIs("Files d'attente")),
  );
  await view.evaluate(`window.ui.setLocale("ar-XB")`);
  check(
    "ar-XB: the mount turns right to left",
    await view.evaluate<boolean>(
      until(
        `document.querySelector("[data-bun-ui]").getAttribute("dir") === "rtl"`,
      ),
    ),
  );
  const mirrored = await view.evaluate<Facts>(FACTS);
  checkEqual(
    "the mount is right to left; the host's page is not",
    [mirrored.lang, mirrored.dir, mirrored.hostLang, mirrored.hostDir],
    ["ar-XB", "rtl", "en", null],
  );
  await view.evaluate(`window.ui.setLocale("en")`);
  check("and back to English", await view.evaluate<boolean>(titleIs("Queues")));

  /* ---------------------------------------------------------------- */
  step("checked when it mounts");

  const refused = await view.evaluate<string | null>(`window.refused`);
  show("a bad tag", refused);
  check(
    "a tag that is not a language: TypeError, naming the option",
    refused !== null &&
      refused.startsWith("TypeError") &&
      refused.includes("locales must be a BCP 47 language tag"),
    refused,
  );
} finally {
  view.close();
  await cleanup();
}
summary();
