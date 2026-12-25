/**
 * The jobs UI as a component of your own React app: `<JobsConsole>` from
 * `@bunnery/ui/jobs/embed`, bundled by the host with its own React, inside
 * its own `QueryClientProvider` and router. Driven in headless Chrome;
 * skips itself without one. Each step is asserted.
 *
 * ```bash
 * bun 07-embed/jobs-console.ts
 * ```
 *
 * - With `onNavigate` the console hands every navigation to the host, and
 *   `location` (the host router's path, read on every render) is how the
 *   host's own links reach it.
 * - `queryClient` puts the UI's queries in the host's client, under keys of
 *   their own: the host's `["meta"]` and the UI's are two entries. When the
 *   console unmounts, the host's client is never cleared.
 * - `theme` takes colours by token; a new `locale` prop switches the
 *   language at once.
 * - A missing `apiBase` throws a `TypeError` naming the component when it
 *   first renders, for the host's error boundary.
 * - The stylesheet is the mount's, scoped to `[data-bun-ui="jobs"]`: here
 *   served by the jobs UI's router at `<basePath>/mount.css`; a bundling
 *   host imports `@bunnery/ui/jobs/mount.css` instead.
 */
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { chromeOrSkip, openView, textOf } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("<JobsConsole> in a host React app");

const chromePath = chromeOrSkip();

const jobs = new BunJobs({
  namespace: "examples-ui-embed",
  driver: new MemoryDriver(),
  publishEvents: true,
});
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
});
// Only for its /mount.css: the console itself is the host's bundle.
const ui = jobsUi({ api, basePath: "/admin/jobs-ui" });

const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "helpers", "host.tsx")],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!built.success)
  throw new AggregateError(built.logs, "the host app did not build");
const script = await built.outputs
  .find((output) => output.kind === "entry-point")!
  .text();
show(
  "the host's bundle",
  `${(script.length / 1024).toFixed(0)} KiB, React included once`,
);

const page = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/admin/jobs-ui/mount.css"></head>
<body><div id="root"></div><script type="module" src="/host.js"></script></body></html>`;

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/host.js", (_req, res) => res.type("js").send(script));
// Every path of the host's console answers the host's page.
app.get("/admin/jobs{/*rest}", (_req, res) => res.type("html").send(page));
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

const click = (id: string) =>
  view.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
const until = (expression: string) =>
  view.evaluate<boolean>(`new Promise((resolve) => {
    const deadline = Date.now() + 15000;
    const poll = () => {
      let ok = false;
      try { ok = Boolean(${expression}); } catch {}
      if (ok) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(poll, 50);
    };
    poll();
  })`);
const heading = `document.querySelector('[data-bun-ui="jobs"] h1')?.textContent.trim()`;

try {
  /* ---------------------------------------------------------------- */
  step("Rendered where the host places it, in French, with the host's accent");

  await view.navigate(`${origin}/admin/jobs`);
  check(
    "the Overview, in French",
    await until(`${heading} === "Vue d’ensemble"`),
    await view.evaluate(textOf('[data-bun-ui="jobs"] h1')),
  );
  checkEqual(
    "its root is inside the host's slot",
    await view.evaluate<boolean>(
      `document.querySelector('#console-slot > [data-bun-ui="jobs"]') !== null`,
    ),
    true,
  );
  checkEqual(
    "lang on its root, never on the host's <html>",
    await view.evaluate<string[]>(
      `[document.querySelector('[data-bun-ui="jobs"]').getAttribute("lang"), document.documentElement.lang]`,
    ),
    ["fr", "en"],
  );
  checkEqual(
    "the accent from theme",
    await view.evaluate<string>(
      `getComputedStyle(document.querySelector('[data-bun-ui="jobs"]')).getPropertyValue("--accent").trim()`,
    ),
    "#0a7d6c",
  );

  /* ---------------------------------------------------------------- */
  step("Navigation: the console's own links, and the host's");

  await view.evaluate(
    `[...document.querySelectorAll('[data-bun-ui="jobs"] [data-testid="section-tabs"] a')].find((link) => link.getAttribute("href")?.endsWith("/workers")).click()`,
  );
  check(
    "a link of the console's own goes through onNavigate",
    await until(
      `window.hostLog.navigations.some((n) => n.path === "/admin/jobs/workers")`,
    ),
    await view.evaluate("window.hostLog.navigations"),
  );
  checkEqual(
    "and the URL follows",
    await view.evaluate<string>("location.pathname"),
    "/admin/jobs/workers",
  );

  await click("host-queues");
  check(
    "the host's link reaches it through location",
    await until(
      `location.pathname === "/admin/jobs/queues" && document.querySelector('[data-bun-ui="jobs"] h1')?.textContent.includes("ueue")`,
    ),
    await view.evaluate(textOf('[data-bun-ui="jobs"] h1')),
  );

  /* ---------------------------------------------------------------- */
  step("One query client, two entries under one key");

  checkEqual(
    'the host\'s own ["meta"] still answers for the host',
    await view.evaluate(textOf("#host-meta")),
    "host",
  );
  const queries = await view.evaluate<number>(
    `window.hostQueryClient.getQueryCache().getAll().length`,
  );
  show("queries in the host's client", queries);
  check("the UI's queries live in the host's client", queries > 1, queries);

  /* ---------------------------------------------------------------- */
  step("A new locale prop switches the language");

  await click("host-english");
  await view.evaluate(
    `(() => { window.history.pushState(null, "", "/admin/jobs"); dispatchEvent(new PopStateEvent("popstate")); })()`,
  );
  check(
    "the Overview, in English",
    await until(`${heading} === "Overview"`),
    await view.evaluate(textOf('[data-bun-ui="jobs"] h1')),
  );

  /* ---------------------------------------------------------------- */
  step("Unmounting leaves the host's client alone");

  await click("host-hide");
  check(
    "the console is gone",
    await until(`document.querySelector('[data-bun-ui="jobs"]') === null`),
  );
  checkEqual(
    "the host's own query is still cached",
    await view.evaluate<unknown>(
      `window.hostQueryClient.getQueryData(["meta"])`,
    ),
    { owner: "host" },
  );

  /* ---------------------------------------------------------------- */
  step("A missing apiBase: a TypeError for the host's error boundary");

  await view.navigate(`${origin}/admin/jobs`);
  await until(heading);
  await click("host-break");
  check("caught", await until(`document.getElementById("caught") !== null`));
  const caught = await view.evaluate<string>(
    `document.getElementById("caught").textContent`,
  );
  show("the error", caught);
  check(
    "a TypeError naming the component",
    caught.startsWith("TypeError") && caught.includes("JobsConsole"),
    caught,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
