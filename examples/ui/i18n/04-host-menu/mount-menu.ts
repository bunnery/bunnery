/**
 * A host's own side menu beside a mounted UI, in the language the UI shows,
 * in headless Chrome: the host page mounts the jobs UI with `mountJobsUi`
 * and draws its own menu from `onSectionLabels`, which the UI calls with
 * each section's name once it has rendered and again on every change.
 *
 * ```bash
 * bun 04-host-menu/mount-menu.ts
 * ```
 *
 * - **`onSectionLabels(labels)`**: every section's name, by id, in the
 *   language the UI shows, from the host's messages (and, with an app's
 *   `i18n`, what its sources load and its translator answers later).
 * - **`onLocaleChange(locale)`**: the language shown, so the host's own
 *   text can follow it.
 * - **`ui.sectionLabels()`** answers the same names at any time.
 * - **`ui.setLocale(tag)`** switches the UI, and the host's menu with it.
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
title("a host's side menu beside a mounted UI");

const jobs = new BunJobs({
  namespace: "i18n-host-menu-example",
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
  locales: ["en", "de", "fr"],
  messages: {
    de: {
      "jobs.sections.overview": "Übersicht",
      "jobs.sections.queues": "Warteschlangen",
      "jobs.queues.title": "Warteschlangen",
    },
    fr: {
      "jobs.sections.overview": "Vue d''ensemble",
      "jobs.sections.queues": "Files d'attente",
      "jobs.queues.title": "Files d'attente",
    },
  },
};

const script = `
import { mountJobsUi } from ${JSON.stringify(tags.module.href)};
const options = JSON.parse(document.getElementById("host-config").textContent);
const menu = document.getElementById("host-menu");
window.told = [];
window.locales = [];
window.ui = mountJobsUi(document.getElementById("content"), {
  ...options,
  // The host's own menu: the UI's sections, named as the UI names them.
  onSectionLabels: (names) => {
    window.told.push(names);
    menu.replaceChildren(
      ...["overview", "queues", "workers"].map((id) => {
        const link = document.createElement("a");
        link.dataset.section = id;
        link.textContent = names[id];
        return link;
      }),
    );
  },
  onLocaleChange: (locale) => {
    window.locales.push(locale);
    menu.lang = locale;
  },
});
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
<nav id="host-menu"></nav>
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

/** The host's menu: its language and each link's text. */
const MENU = `(() => {
  const menu = document.getElementById("host-menu");
  return {
    lang: menu.lang,
    links: [...menu.querySelectorAll("a")].map((link) => link.textContent),
  };
})()`;

/** What {@link MENU} returns. */
interface Menu {
  lang: string;
  links: string[];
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

/** Page-side: resolves once the host's menu names the queues `text`. */
function menuSays(text: string): string {
  return until(
    `document.querySelector('#host-menu [data-section="queues"]')?.textContent === ${JSON.stringify(text)}`,
  );
}

try {
  /* ---------------------------------------------------------------- */
  step("the host's menu in the UI's German");

  await view.navigate(`${origin}/admin/jobs/queues`);
  check(
    "the mount draws its screen",
    await view.evaluate<boolean>(waitForSelector("[data-bun-ui] h1")),
    pageConsole,
  );
  check(
    "the host's menu names the queues as the UI does",
    await view.evaluate<boolean>(menuSays("Warteschlangen")),
  );
  const german = await view.evaluate<Menu>(MENU);
  show("menu", german);
  checkEqual(
    "the menu in German, workers in English (no German for it)",
    german,
    {
      lang: "de",
      links: ["Übersicht", "Warteschlangen", "Workers"],
    },
  );

  /* ---------------------------------------------------------------- */
  step("setLocale() switches the UI, and the host's menu with it");

  await view.evaluate(`window.ui.setLocale("fr")`);
  check(
    "the host's menu in French",
    await view.evaluate<boolean>(menuSays("Files d'attente")),
  );
  const french = await view.evaluate<Menu>(MENU);
  checkEqual("'' is one apostrophe, as in the UI", french, {
    lang: "fr",
    links: ["Vue d'ensemble", "Files d'attente", "Workers"],
  });
  checkEqual(
    "sectionLabels() answers the names the menu shows",
    await view.evaluate<string[]>(
      `["overview", "queues", "workers"].map((id) => window.ui.sectionLabels()[id])`,
    ),
    french.links,
  );
  checkEqual(
    "told once per language",
    await view.evaluate<[number, string[]]>(
      `[window.told.length, window.locales]`,
    ),
    [2, ["de", "fr"]],
  );
} finally {
  view.close();
  await cleanup();
}
summary();
