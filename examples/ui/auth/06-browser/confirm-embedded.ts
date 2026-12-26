/**
 * "Confirm it's you" inside a host's own page, two ways: `<ConfirmIdentity>`
 * from `@bunnery/ui/auth/embed` in the host's React app (bundled here as a
 * host's build would), and `/confirm` of the prebuilt `mountAuthUi()`. In
 * headless Chrome; skips visibly without one.
 *
 * ```bash
 * bun 06-browser/confirm-embedded.ts
 * ```
 *
 * - **`<ConfirmIdentity onSignedIn>`** is always in place: it asks for the
 *   password over @bunnery/auth's `stepUpHandler()` (the `stepUp` option of
 *   `authUi()`), says so when it is wrong, and once confirmed calls
 *   `onSignedIn({ target })` with the page's `returnTo`, or `afterSignIn`
 *   without one, instead of a page load.
 * - **Mounted** at `/account`, `/account/confirm?returnTo=…` does the same
 *   through the mount's `onSignedIn`.
 * - **The control**: pages without `stepUp` cannot confirm with a password,
 *   so `<ConfirmIdentity>` offers "Sign in again" and asks no password.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@bunnery/auth";
import { stepUpHandler } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fill, press, until } from "../../idle/helpers/browser";
import { UI_PACKAGE } from "../../idle/helpers/control-plane";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title('"Confirm it\'s you" in your own page: embedded and mounted');

const chromePath = chromeOrSkip();
const PASSWORD = "a long enough passphrase";
const EMAIL = "ada@example.com";

/* The prebuilt mount, as an install has it (or built here, in the repo). */
let mountDir = join(UI_PACKAGE, "dist", "auth");
const scratch = mkdtempSync(join(tmpdir(), "bunnery-auth-confirm-"));
if (!existsSync(join(mountDir, "mount", "index.js"))) {
  mountDir = join(scratch, "mount-build");
  const build = Bun.spawnSync(
    ["bun", "scripts/build.ts", "--ui", "auth", "--out", mountDir],
    { cwd: UI_PACKAGE, stdout: "pipe", stderr: "pipe" },
  );
  if (build.exitCode !== 0)
    throw new Error(`the auth mount did not build: ${build.stderr.toString()}`);
}

/* The host's own bundle around <ConfirmIdentity>, as its build makes it. */
const hostDir = join(scratch, "host");
const hostBuild = await Bun.build({
  entrypoints: [
    join(import.meta.dir, "..", "03-embed", "helpers", "confirm.tsx"),
  ],
  outdir: hostDir,
  target: "browser",
  splitting: true,
  naming: "[name].[ext]",
});
if (!hostBuild.success)
  throw new AggregateError(hostBuild.logs, "the host's page did not build");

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
  rateLimit: { enabled: false },
  advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  logger: { disabled: true },
});
const handler = stepUpHandler(auth, {
  clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
});
app.use(handler.basePath, handler.router);
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/orders",
  stepUp: { endpoint: handler.basePath },
  dev: true,
  logger: noopLogger,
});
// The same pages without stepUp: the negative control.
const plain = authUi({
  auth,
  basePath: "/plain-auth",
  afterSignIn: "/orders",
  dev: true,
  logger: noopLogger,
});
app.use(ui.basePath, ui.router);
app.use(plain.basePath, plain.router);
mountAuth(app, auth);
await auth.api.signUpEmail({
  body: { email: EMAIL, password: PASSWORD, name: "Ada" },
});

const head = `<meta charset="utf-8"><title>Acme</title><link rel="stylesheet" href="/auth-mount/mount.css">`;
/** The host's React page: `<ConfirmIdentity>` over `configUrl`. */
const embedded = (
  configUrl: string,
) => `<!doctype html><html lang="en"><head>${head}</head>
<body><header><strong>Acme</strong></header><main id="content"></main>
<script type="module">
import { mount } from "/host/confirm.js";
window.calls = [];
window.marker = "still this page";
mount(document.getElementById("content"), ${JSON.stringify(configUrl)}, ({ target }) => window.calls.push("signedIn " + target));
</script></body></html>`;
/** The host's page with the prebuilt mount at `/account`. */
const mounted = `<!doctype html><html lang="en"><head>${head}</head>
<body><header><strong>Acme</strong></header><main id="content"></main>
<script type="module">
import { mountAuthUi } from "/auth-mount/mount/index.js";
window.calls = [];
window.marker = "still this page";
mountAuthUi(document.getElementById("content"), {
  basePath: "/account",
  configUrl: "/auth/config.json",
  onNavigate: (path) => { window.calls.push("navigate " + path); history.pushState(null, "", path); },
  onSignedIn: ({ target }) => window.calls.push("signedIn " + target),
});
</script></body></html>`;

app.get("/auth-mount/{*file}", (req, res) => {
  const file = Bun.file(join(mountDir, req.path.slice("/auth-mount/".length)));
  res.type(req.path.endsWith(".css") ? "css" : "js").send(file);
});
app.get("/host/{*file}", (req, res) => {
  const file = Bun.file(join(hostDir, req.path.slice("/host/".length)));
  res.type("js").send(file);
});
app.get("/confirm-page", (_req, res) =>
  res.type("html").send(embedded("/auth/config.json")),
);
app.get("/plain-confirm-page", (_req, res) =>
  res.type("html").send(embedded("/plain-auth/config.json")),
);
app.get("/account/{*rest}", (_req, res) => res.type("html").send(mounted));
app.get("/start", (_req, res) =>
  res
    .type("html")
    .send(
      `<!doctype html><html lang="en"><head>${head}</head><body></body></html>`,
    ),
);

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  rmSync(scratch, { recursive: true, force: true });
};
const view = await openView(chromePath, pageConsole, shutdown);
const inContent = (selector: string) =>
  `document.querySelector('#content [data-bun-ui="auth"] ${selector}')`;
/** Whether the page says `words`, within 15 s. */
const says = (words: string) =>
  until(view, `document.body.textContent.includes(${JSON.stringify(words)})`);

/** Confirms with the password in the step-up form inside `#content`. */
async function confirmWith(password: string): Promise<void> {
  await fill(view, '#content [data-testid="step-up-password"]', password);
  await press(view, "#content form", "Continue");
}

try {
  /* ---------------------------------------------------------------- */
  step("Sign in, in this browser");

  await view.navigate(`${origin}/start`);
  const signedIn =
    await view.evaluate<number>(`fetch("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ${JSON.stringify(EMAIL)}, password: ${JSON.stringify(PASSWORD)} }),
  }).then((response) => response.status)`);
  checkEqual("signed in", signedIn, 200);

  /* ---------------------------------------------------------------- */
  step("<ConfirmIdentity> in the host's React page");

  await view.navigate(`${origin}/confirm-page`);
  check(
    "it asks for the password, in your <main>",
    await until(view, inContent('[data-testid="step-up-password"]')),
    {
      html: await view.evaluate(`document.body.innerHTML.slice(0, 400)`),
      console: pageConsole.slice(-5),
    },
  );
  check("naming who is signed in", await says(`Signed in as ${EMAIL}.`));
  checkEqual(
    "your header is still yours",
    await view.evaluate<string>(`document.querySelector("header").textContent`),
    "Acme",
  );
  await confirmWith("not the password");
  check(
    "a wrong password: said so",
    await says("That password isn't right. Try again."),
  );
  checkEqual("and no call back", await view.evaluate("window.calls"), []);
  await confirmWith(PASSWORD);
  check(
    "confirmed: onSignedIn({ target: afterSignIn })",
    await until(view, `window.calls.includes("signedIn /orders")`),
    await view.evaluate("window.calls"),
  );
  checkEqual(
    "and no page load",
    await view.evaluate<string>("window.marker"),
    "still this page",
  );

  await view.navigate(`${origin}/confirm-page?returnTo=%2Forders%2F42`);
  await until(view, inContent('[data-testid="step-up-password"]'));
  await confirmWith(PASSWORD);
  check(
    "with ?returnTo=/orders/42: onSignedIn({ target: /orders/42 })",
    await until(view, `window.calls.includes("signedIn /orders/42")`),
    await view.evaluate("window.calls"),
  );

  /* ---------------------------------------------------------------- */
  step("mountAuthUi(): /account/confirm, with the way back");

  await view.navigate(`${origin}/account/confirm?returnTo=%2Forders%2F7`);
  check(
    "it asks for the password",
    await until(view, inContent('[data-testid="step-up-password"]')),
    await view.evaluate(`document.body.innerHTML.slice(0, 400)`),
  );
  await confirmWith(PASSWORD);
  check(
    "confirmed: onSignedIn({ target: /orders/7 })",
    await until(view, `window.calls.includes("signedIn /orders/7")`),
    await view.evaluate("window.calls"),
  );
  show("what your page was told", await view.evaluate("window.calls"));

  /* ---------------------------------------------------------------- */
  step("Negative control: pages without stepUp cannot confirm");

  await view.navigate(`${origin}/plain-confirm-page`);
  check(
    'it offers "Sign in again"',
    await until(
      view,
      `[...document.querySelectorAll('#content [data-testid="confirm"] button')].some((b) => b.textContent.trim() === "Sign in again")`,
    ),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  checkEqual(
    "and asks no password",
    await view.evaluate<boolean>(
      `${inContent('[data-testid="step-up-password"]')} !== null`,
    ),
    false,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
