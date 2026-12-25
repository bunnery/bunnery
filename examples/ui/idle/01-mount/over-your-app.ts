/**
 * `mountIdleTimeout()` from `@bunnery/ui/idle/mount` over a page of your
 * own that uses no React: the warning popup with its countdown and "Stay
 * signed in", the lock screen that takes your app out of the page and puts
 * it back as it was, the tries left after a wrong password, the host
 * reporting what the page cannot see (`report`, `refused`), the language
 * switched with `setLocale()`, signing out, and `unmount()`. Driven in
 * headless Chrome against a real control plane; skips itself without one.
 * Each step is asserted.
 *
 * ```bash
 * bun 01-mount/over-your-app.ts
 * ```
 *
 * - The mount is a prebuilt module with React bundled in: a published
 *   install of `@bunnery/ui` has it under `dist/idle/`. In this repository
 *   that folder is not kept, so the example builds it first with the
 *   package's own build script, into a temporary folder.
 * - The control plane's clock is the example's, so two idle minutes take
 *   none: the page learns what is left from the server's answers.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { fill, press, text, until } from "../helpers/browser";
import { controlPlane, PASSWORD, UI_PACKAGE } from "../helpers/control-plane";

title("mountIdleTimeout() over a page of your own");

const chromePath = chromeOrSkip();

/* The prebuilt mount, as an install has it (or built here, in the repo). */
let mountDir = join(UI_PACKAGE, "dist", "idle");
let built: string | undefined;
if (!existsSync(join(mountDir, "mount", "index.js"))) {
  built = mkdtempSync(join(tmpdir(), "bunnery-idle-mount-"));
  const build = Bun.spawnSync(
    ["bun", "scripts/build.ts", "--ui", "idle", "--out", built],
    {
      cwd: UI_PACKAGE,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (build.exitCode !== 0)
    throw new Error(`the idle mount did not build: ${build.stderr.toString()}`);
  mountDir = built;
}

const page = `<!doctype html><html lang="en"><head>
<link rel="stylesheet" href="/idle/mount.css"></head>
<body><div id="app"><h1>Orders</h1><label>Note <input id="draft" placeholder="Call the courier"></label></div>
<script type="module">
import { mountIdleTimeout } from "/idle/mount/index.js";
const log = { covered: [], signedOut: 0 };
window.hostLog = log;
window.idle = mountIdleTimeout(document.getElementById("app"), {
  apiBase: "/admin/security-api",
  appName: "Back office",
  who: "Ada Obi (ada@example.com)",
  headers: () => ({ "x-op": "alice" }),
  locales: ["en", "fr"],
  messages: { fr: { "kit.idle.lockTitle": "{app} est verrouillé" } },
  onCoveredChange: (out) => log.covered.push(out),
  onSignedOut: () => { log.signedOut += 1; },
});
</script></body></html>`;

const plane = await controlPlane((app) => {
  app.get("/app", (_req, res) => res.type("html").send(page));
  app.get("/idle/{*file}", (req, res) => {
    const file = Bun.file(join(mountDir, req.path.slice("/idle/".length)));
    res.type(req.path.endsWith(".css") ? "css" : "js").send(file);
  });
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
  step("Twenty seconds left: the warning, over the app, with its countdown");

  // An earlier page of the app started the session; 100 s pass.
  await plane.ask();
  plane.advance(100_000);
  await view.navigate(`${plane.origin}/app`);
  check(
    "the warning shows",
    await until(
      view,
      `document.querySelector('[data-testid="idle-warning"][open]')`,
    ),
  );
  checkEqual(
    "its title",
    await text(view, '[data-testid="idle-warning"] h2'),
    "Back office is checking that you are still there",
  );
  const countdown = await text(view, '[data-testid="idle-countdown"]');
  show("the countdown", countdown);
  check(
    "it counts down from what the server said is left",
    /^0:(?:1\d|20)$/.test(countdown ?? ""),
    countdown,
  );
  check(
    "the app stays in the page under a warning",
    await view.evaluate<boolean>(appShown),
  );
  check(
    "the screens render in their own root, not in the app",
    await view.evaluate<boolean>(
      `document.querySelector('body > [data-bun-ui="idle"]') !== null && document.querySelector('#app [data-bun-ui]') === null`,
    ),
  );

  await press(view, '[data-testid="idle-warning"]', "Stay signed in");
  check(
    "Stay signed in closes it",
    await until(
      view,
      `!document.querySelector('[data-testid="idle-warning"][open]')`,
    ),
  );
  checkEqual(
    "and the server counts the whole two minutes again",
    (await plane.ask()).idle?.remainingMs,
    120_000,
  );

  /* ---------------------------------------------------------------- */
  step("Away three minutes: the lock takes the app out of the page");

  await fill(view, "#draft", "Courier at four");
  plane.advance(3 * 60_000);
  // The host's router moved: what the page cannot see, so the host says so.
  await view.evaluate(`window.idle.report("navigation")`);
  check(
    "the lock screen shows",
    await until(view, `document.querySelector('[data-testid="idle-lock"]')`),
  );
  checkEqual(
    "its title names the app",
    await text(view, '[data-testid="idle-lock"] h1'),
    "Back office is locked",
  );
  check(
    "it says who is signed in",
    (await text(view, '[data-testid="idle-lock"]'))?.includes(
      "Signed in as Ada Obi (ada@example.com)",
    ) ?? false,
  );
  checkEqual(
    "the app's element left the page",
    await view.evaluate<boolean>(appShown),
    false,
  );
  checkEqual(
    "the password field",
    await view.evaluate<string | null>(
      `document.querySelector('[data-testid="idle-lock"] input[name="password"]')?.getAttribute("autocomplete") ?? null`,
    ),
    "current-password",
  );
  checkEqual(
    "onCoveredChange heard it",
    await view.evaluate<boolean>(`window.hostLog.covered.at(-1)`),
    true,
  );

  /* ---------------------------------------------------------------- */
  step("A wrong password, then the right one");

  await fill(
    view,
    '[data-testid="idle-lock"] input[name="password"]',
    "not-the-password",
  );
  await press(view, '[data-testid="idle-lock"]', "Unlock");
  check(
    "a wrong password is refused",
    await until(
      view,
      `document.querySelector('[data-testid="idle-lock-failure"]')`,
    ),
  );
  // The element can be drawn a frame before its message is filled in.
  await until(
    view,
    `/\\d+ tries left/.test(document.querySelector('[data-testid="idle-lock-failure"]')?.textContent ?? "")`,
  );
  const failure = await text(view, '[data-testid="idle-lock-failure"]');
  show("it says", failure);
  check("with the tries left", /\d+ tries left/.test(failure ?? ""), failure);

  await fill(
    view,
    '[data-testid="idle-lock"] input[name="password"]',
    PASSWORD,
  );
  await press(view, '[data-testid="idle-lock"]', "Unlock");
  check(
    "the right one opens it",
    await until(
      view,
      `!document.querySelector('[data-testid="idle-lock"]') && ${appShown}`,
    ),
  );
  checkEqual(
    "the app is back as it was left",
    await view.evaluate<string>(`document.getElementById("draft").value`),
    "Courier at four",
  );
  checkEqual(
    "onCoveredChange heard that too",
    await view.evaluate<boolean>(`window.hostLog.covered.at(-1)`),
    false,
  );

  /* ---------------------------------------------------------------- */
  step("setLocale(), and a lock the host's own API reported");

  await view.evaluate(`window.idle.setLocale("fr")`);
  plane.advance(3 * 60_000);
  // The host's API answered 401 session_locked: it tells the timeout.
  await view.evaluate(`window.idle.refused("locked")`);
  check(
    "locked again",
    await until(view, `document.querySelector('[data-testid="idle-lock"]')`),
  );
  checkEqual(
    "in French, from your messages",
    await text(view, '[data-testid="idle-lock"] h1'),
    "Back office est verrouillé",
  );
  checkEqual(
    "lang on the screens' root, never on the page",
    await view.evaluate<string[]>(
      `[document.querySelector('[data-bun-ui="idle"] [lang]')?.getAttribute("lang") ?? document.querySelector('[data-bun-ui="idle"]').getAttribute("lang"), document.documentElement.lang]`,
    ),
    ["fr", "en"],
  );

  /* ---------------------------------------------------------------- */
  step("Sign out instead, then unmount()");

  await press(view, '[data-testid="idle-lock"]', "Sign out instead");
  check(
    "the signed-out screen",
    await until(view, `window.hostLog.signedOut === 1`),
    await text(view, '[data-bun-ui="idle"]'),
  );
  checkEqual("the host's end ran", plane.ended, ["s-alice"]);
  checkEqual(
    "the app stays out of the page once signed out",
    await view.evaluate<boolean>(appShown),
    false,
  );

  await view.evaluate(`window.idle.unmount()`);
  check("unmount() puts the app back", await view.evaluate<boolean>(appShown));
  checkEqual(
    "and removes the screens",
    await view.evaluate<boolean>(
      `document.querySelector('[data-bun-ui="idle"]') === null`,
    ),
    true,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
