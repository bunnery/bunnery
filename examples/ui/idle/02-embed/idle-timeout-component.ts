/**
 * `<IdleTimeout>` from `@bunnery/ui/idle/embed` around a host React 19 app,
 * bundled by the host with its own React and TanStack Query: the app
 * rendered from the first answer, `useIdleTimeout()` inside it, a lock the
 * host's API reported keeping the app's state while it is out of the page,
 * `signOut()` from the hook resetting the host's queries, the screens in a
 * portal of their own, and a `queryClient` without `resetQueries()`
 * refused. Driven in headless Chrome against a real control plane; skips
 * itself without one. Each step is asserted.
 *
 * ```bash
 * bun 02-embed/idle-timeout-component.ts
 * ```
 *
 * - `queryClient` is reset after signing out, so nothing cached for one
 *   person shows to the next; stopping and refetching while the page is
 *   covered stays with `onCoveredChange`.
 * - The entry imports no stylesheet: the host links `mount.css`, scoped to
 *   `[data-bun-ui="idle"]`. A published install has it under
 *   `dist/idle/`; in this repository the example builds it first.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { fill, press, text, until } from "../helpers/browser";
import { controlPlane, PASSWORD, UI_PACKAGE } from "../helpers/control-plane";

title("<IdleTimeout> around a host React app");

const chromePath = chromeOrSkip();

/* The scoped stylesheet, as an install has it (or built here, in the repo). */
let css = join(UI_PACKAGE, "dist", "idle", "mount.css");
let built: string | undefined;
if (!existsSync(css)) {
  built = mkdtempSync(join(tmpdir(), "bunnery-idle-css-"));
  const build = Bun.spawnSync(
    ["bun", "scripts/build.ts", "--ui", "idle", "--out", built],
    {
      cwd: UI_PACKAGE,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (build.exitCode !== 0)
    throw new Error(
      `the idle stylesheet did not build: ${build.stderr.toString()}`,
    );
  css = join(built, "mount.css");
}

const bundle = await Bun.build({
  entrypoints: [join(import.meta.dir, "..", "helpers", "embed-host.tsx")],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!bundle.success)
  throw new AggregateError(bundle.logs, "the host app did not build");
const script = await bundle.outputs
  .find((output) => output.kind === "entry-point")!
  .text();

const page = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/mount.css"></head>
<body><div id="root"></div><script type="module" src="/host.js"></script></body></html>`;

const plane = await controlPlane((app) => {
  app.get("/app", (_req, res) => res.type("html").send(page));
  app.get("/host.js", (_req, res) => res.type("js").send(script));
  app.get("/mount.css", (_req, res) => res.type("css").send(Bun.file(css)));
});

const pageConsole: string[] = [];
const shutdown = async () => {
  await plane.close();
  if (built !== undefined) rmSync(built, { recursive: true, force: true });
};
const view = await openView(chromePath, pageConsole, shutdown);
const appShown = `document.getElementById("app") !== null`;

try {
  /* ---------------------------------------------------------------- */
  step("Your app, rendered from the first answer, with the hook inside it");

  await view.navigate(`${plane.origin}/app`);
  check(
    "the app shows",
    await until(
      view,
      `document.getElementById("orders")?.textContent === "order-1, order-2"`,
    ),
  );
  checkEqual(
    "useIdleTimeout() inside: not covered",
    await text(view, "#covered"),
    "false",
  );
  checkEqual(
    "the accent from theme, on the screens' root",
    await view.evaluate<string>(
      `getComputedStyle(document.querySelector('body > [data-bun-ui="idle"]')).getPropertyValue("--accent").trim()`,
    ),
    "#7b3fa0",
  );

  /* ---------------------------------------------------------------- */
  step(
    "A lock the host's API reported: the app out of the page, its state kept",
  );

  plane.advance(3 * 60_000);
  await view.evaluate(`document.getElementById("host-locked").click()`);
  check(
    "the lock screen",
    await until(view, `document.querySelector('[data-testid="idle-lock"]')`),
  );
  checkEqual(
    "the app's element left the page",
    await view.evaluate<boolean>(appShown),
    false,
  );
  check(
    "the screens are a portal, never inside your tree",
    await view.evaluate<boolean>(
      `document.querySelector('#root [data-bun-ui="idle"]') === null`,
    ),
  );
  const rendersBefore = await view.evaluate<number>("window.hostLog.renders");
  await fill(
    view,
    '[data-testid="idle-lock"] input[name="password"]',
    PASSWORD,
  );
  await press(view, '[data-testid="idle-lock"]', "Unlock");
  check("unlocked, the app back", await until(view, appShown));
  checkEqual(
    "with its query still cached",
    await text(view, "#orders"),
    "order-1, order-2",
  );
  show(
    "renders of the host's screen while locked and after",
    (await view.evaluate<number>("window.hostLog.renders")) - rendersBefore,
  );
  checkEqual(
    "onCoveredChange heard both",
    await view.evaluate<boolean[]>("window.hostLog.covered.slice(-2)"),
    [true, false],
  );

  /* ---------------------------------------------------------------- */
  step("signOut() from the hook: the host's queries reset");

  const fetchesBefore = await view.evaluate<number>("window.hostLog.fetches");
  await view.evaluate(`document.getElementById("host-sign-out").click()`);
  check("signed out", await until(view, "window.hostLog.signedOut === 1"));
  checkEqual("the host's end ran", plane.ended, ["s-alice"]);
  // resetQueries() drops what was cached and, the screen still mounted,
  // asks again: what shows next is fetched for whoever signs in next.
  check(
    "the host's cached orders were reset and fetched afresh",
    await until(view, `window.hostLog.fetches === ${fetchesBefore + 1}`),
    await view.evaluate("window.hostLog.fetches"),
  );

  /* ---------------------------------------------------------------- */
  step("A queryClient without resetQueries(): a TypeError");

  await view.evaluate(`document.getElementById("host-break").click()`);
  check("caught", await until(view, `document.getElementById("caught")`));
  const caught = await text(view, "#caught");
  show("the error", caught);
  check(
    "a TypeError about queryClient",
    (caught ?? "").startsWith("TypeError") &&
      (caught ?? "").includes("queryClient"),
    caught,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
