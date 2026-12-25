/**
 * The security UI as a component of your own React app: `<SecurityConsole>`
 * from `@bunnery/ui/security/embed`, bundled by the host with its own React,
 * its sections trimmed, its colours by token, and its navigation through the
 * host's router. Driven in headless Chrome; skips itself without one. Each
 * step is asserted.
 *
 * ```bash
 * bun 04-embed/security-console.ts
 * ```
 *
 * - `headers` is how the console's calls carry the host's sign-in; here an
 *   operator id the API's `authenticate` reads.
 * - `sections` leaves sections out of its tabs; a link to one shows "Not
 *   available here". It is presentation: the API still decides access.
 * - A missing `basePath` throws a `TypeError` naming the component when it
 *   first renders.
 */
import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";
import { chromeOrSkip, openView, textOf } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("<SecurityConsole> in a host React app");

const chromePath = chromeOrSkip();

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  logger: () => {},
});
// Only for its /mount.css: the console itself is the host's bundle.
const ui = securityUi({
  api,
  basePath: "/admin/security-ui",
  logger: () => {},
});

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

const page = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/admin/security-ui/mount.css"></head>
<body><div id="root"></div><script type="module" src="/host.js"></script></body></html>`;

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/host.js", (_req, res) => res.type("js").send(script));
app.get("/admin/security{/*rest}", (_req, res) => res.type("html").send(page));
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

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
const root = `document.querySelector('[data-bun-ui="security"]')`;

try {
  /* ---------------------------------------------------------------- */
  step("Rendered in the host's page, with the host's colours");

  await view.navigate(`${origin}/admin/security`);
  // Its first screen, once the tabs (drawn from the operator's permissions) are in.
  check(
    "the first screen drew",
    await until(
      `${root}?.querySelectorAll('[data-testid="section-tabs"] a').length > 0`,
    ),
    await view.evaluate(textOf("h1")),
  );
  show(
    "its heading",
    await view.evaluate(textOf('[data-bun-ui="security"] h1')),
  );
  checkEqual(
    "the dark accent from theme",
    await view.evaluate<string>(
      `getComputedStyle(${root}).getPropertyValue("--accent").trim()`,
    ),
    "#ffb347",
  );

  /* ---------------------------------------------------------------- */
  step("sections: left out of its tabs");

  const tabs = await view.evaluate<string[]>(
    `[...${root}.querySelectorAll('[data-testid="section-tabs"] a')].map((link) => link.textContent.trim())`,
  );
  show("tabs", tabs);
  check(
    "Audit and Agents left out, Bans kept",
    !tabs.includes("Audit") &&
      !tabs.includes("Agents") &&
      tabs.includes("Bans"),
    tabs,
  );

  await view.evaluate(`document.getElementById("host-audit").click()`);
  check(
    "the host's link to a hidden section shows it is not available here",
    await until(`${root}.querySelector('[data-testid="section-unavailable"]')`),
    await view.evaluate(textOf('[data-bun-ui="security"] main')),
  );

  /* ---------------------------------------------------------------- */
  step("Its own links go through onNavigate");

  await view.evaluate(
    `[...${root}.querySelectorAll('[data-testid="section-tabs"] a')].find((link) => link.textContent.trim() === "Bans").click()`,
  );
  check(
    "handed to the host",
    await until(`window.hostLog.navigations.includes("/admin/security/bans")`),
    await view.evaluate("window.hostLog.navigations"),
  );
  checkEqual(
    "and the URL follows",
    await view.evaluate<string>("location.pathname"),
    "/admin/security/bans",
  );

  /* ---------------------------------------------------------------- */
  step("A missing basePath: a TypeError for the host's error boundary");

  await view.evaluate(`document.getElementById("host-break").click()`);
  check("caught", await until(`document.getElementById("caught") !== null`));
  const caught = await view.evaluate<string>(
    `document.getElementById("caught").textContent`,
  );
  show("the error", caught);
  check(
    "a TypeError naming the component",
    caught.startsWith("TypeError") && caught.includes("SecurityConsole"),
    caught,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
