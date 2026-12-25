/**
 * `mountAuthUi()` from `@bunnery/ui/auth/mount` in a page of your own, in
 * headless Chrome: the sign-in pages read `authUi()`'s `config.json`, drawn
 * in your layout at your own path, your router told where to go
 * (`onNavigate`, `onSignedIn`, `onSignedOut`), and the refusals. Skips
 * visibly without Chrome.
 *
 * ```bash
 * bun 06-browser/mount.ts
 * ```
 *
 * - `configUrl` (or `config`): exactly one; neither or both is a
 *   `TypeError`.
 * - `basePath` is where your page routes the pages' paths: a link to
 *   "Create one" calls `onNavigate("/account/sign-up?returnTo=…")`, keeping
 *   the `returnTo` the page was opened with.
 * - Once signed in, `onSignedIn({ target })` gets the checked `returnTo`, or
 *   `afterSignIn`, instead of a page load; `onSignedOut` likewise.
 * - The prebuilt mount is under `dist/auth/` in an install of `@bunnery/ui`;
 *   in this repository it is built here first.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { UI_PACKAGE } from "../../idle/helpers/control-plane";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("mountAuthUi() in a page of your own");

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";

/* The prebuilt mount, as an install has it (or built here, in the repo). */
let mountDir = join(UI_PACKAGE, "dist", "auth");
let built: string | undefined;
if (!existsSync(join(mountDir, "mount", "index.js"))) {
  built = mkdtempSync(join(tmpdir(), "bunnery-auth-mount-"));
  const build = Bun.spawnSync(
    ["bun", "scripts/build.ts", "--ui", "auth", "--out", built],
    { cwd: UI_PACKAGE, stdout: "pipe", stderr: "pipe" },
  );
  if (build.exitCode !== 0)
    throw new Error(`the auth mount did not build: ${build.stderr.toString()}`);
  mountDir = built;
}

const app = new BunHttpAdapter(0, { logger: noopLogger });
await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${app.server!.port}`;
const auth = betterAuth({
  baseURL: origin,
  secret: "examples-only-secret-change-me-0123456789",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
  logger: { disabled: true },
});
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/orders",
  afterSignOut: "/",
  dev: true,
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);
await auth.api.signUpEmail({
  body: { email: "ada@example.com", password: PASSWORD, name: "Ada" },
});

/** Your page: a header of yours, the pages mounted at `/account/*` with `options` (JS source). */
const page = (options: string) => `<!doctype html><html lang="en"><head>
<link rel="stylesheet" href="/auth-mount/mount.css"></head>
<body><header><strong>Acme</strong></header><main id="content"></main>
<script type="module">
import { mountAuthUi } from "/auth-mount/mount/index.js";
window.calls = [];
try {
  window.ui = mountAuthUi(document.getElementById("content"), {
    basePath: "/account",
    onNavigate: (path) => { window.calls.push("navigate " + path); history.pushState(null, "", path); },
    onSignedIn: ({ target }) => window.calls.push("signedIn " + target),
    onSignedOut: ({ target }) => window.calls.push("signedOut " + target),
    ${options}
  });
} catch (error) {
  window.refused = error.name + ": " + error.message;
}
</script></body></html>`;

app.get("/auth-mount/{*file}", (req, res) => {
  const file = Bun.file(join(mountDir, req.path.slice("/auth-mount/".length)));
  res.type(req.path.endsWith(".css") ? "css" : "js").send(file);
});
app.get("/account/{*rest}", (_req, res) =>
  res.type("html").send(page(`configUrl: "/auth/config.json",`)),
);
app.get("/neither", (_req, res) => res.type("html").send(page("")));
app.get("/both", (_req, res) =>
  res.type("html").send(page(`configUrl: "/auth/config.json", config: {},`)),
);

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  if (built !== undefined) rmSync(built, { recursive: true, force: true });
};
const view = await openView(chromePath, pageConsole, shutdown);
const inContent = (selector: string) =>
  `document.querySelector('#content [data-bun-ui="auth"] ${selector}')`;

try {
  /* ---------------------------------------------------------------- */
  step("The sign-in page, in your layout, from configUrl");

  await view.navigate(`${origin}/account/sign-in?returnTo=%2Forders%2F42`);
  check(
    "the form, inside your <main>",
    await until(view, `${inContent('input[type="password"]')}`),
    await view.evaluate(`document.body.innerHTML.slice(0, 400)`),
  );
  checkEqual(
    "your header is still yours",
    await view.evaluate<string>(`document.querySelector("header").textContent`),
    "Acme",
  );

  /* ---------------------------------------------------------------- */
  step("onNavigate: your router moves between the pages");

  await view.evaluate(
    `[...document.querySelectorAll("#content a")].find((a) => a.textContent.trim() === "Create one").click()`,
  );
  // The page was opened with ?returnTo=/orders/42, and the link keeps it.
  check(
    "onNavigate(/account/sign-up), keeping returnTo",
    await until(
      view,
      `window.calls.includes("navigate /account/sign-up?returnTo=%2Forders%2F42")`,
    ),
    await view.evaluate("window.calls"),
  );

  /* ---------------------------------------------------------------- */
  step("onSignedIn({ target }): the checked returnTo, no page load");

  await view.navigate(`${origin}/account/sign-in?returnTo=%2Forders%2F42`);
  await until(view, inContent('input[type="password"]'));
  await view.evaluate(`window.marker = "still this page"`);
  await fill(view, '#content input[type="email"]', "ada@example.com");
  await fill(view, '#content input[type="password"]', PASSWORD);
  await press(view, "#content form", "Sign in");
  check(
    "onSignedIn(/orders/42)",
    await until(view, `window.calls.includes("signedIn /orders/42")`),
    await view.evaluate("window.calls"),
  );
  checkEqual(
    "and no page load",
    await view.evaluate<string>("window.marker"),
    "still this page",
  );
  show("what your page was told", await view.evaluate("window.calls"));

  /* ---------------------------------------------------------------- */
  step("Exactly one of config and configUrl");

  await view.navigate(`${origin}/neither`);
  check(
    "neither: a TypeError",
    await until(view, `window.refused?.startsWith("TypeError")`),
    await view.evaluate("window.refused"),
  );
  await view.navigate(`${origin}/both`);
  check(
    "both: a TypeError",
    await until(view, `window.refused?.startsWith("TypeError")`),
    await view.evaluate("window.refused"),
  );
} finally {
  view.close();
  await shutdown();
}

summary();
