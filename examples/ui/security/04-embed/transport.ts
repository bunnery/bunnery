/**
 * `<SecurityConsole>`'s transport props, in a host React app: `fetch`,
 * `encryptor`, `headers` and `csrfHeader`, against a control plane behind
 * `encryptedRoute()` that takes its CSRF header under another name. Driven
 * in headless Chrome; skips itself without one. Each step is asserted.
 *
 * ```bash
 * bun 04-embed/transport.ts
 * ```
 *
 * - The props are the mount's options: what `mountSecurityUi()` takes, the
 *   component takes the same way.
 * - **`encryptor`**: every call is sealed before it leaves, then handed to
 *   **`fetch`**, the host's, which sees only sealed requests.
 * - **`headers`** carries the host's sign-in (here an operator id the API's
 *   `authenticate` reads) on every call.
 * - **`csrfHeader`** names the header every write carries, for an API whose
 *   `csrf: { header }` is not the default: here the console's own `POST
 *   /operators/lookup`, which it makes to name the people on a screen.
 */
import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi } from "@bunnery/ui/security";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("<SecurityConsole> with fetch, encryptor, headers and csrfHeader");

const chromePath = chromeOrSkip();

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice", "bob"],
  allowWithoutStepUp: true,
  csrf: { header: "x-host-csrf" },
  operatorNames: (ids) =>
    Object.fromEntries(ids.map((id) => [id, `${id} (directory)`])),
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
  entrypoints: [join(import.meta.dir, "helpers", "transport-host.tsx")],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!built.success)
  throw new AggregateError(built.logs, "the host app did not build");
const script = await built.outputs
  .find((output) => output.kind === "entry-point")!
  .text();

const page = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/admin/security-ui/mount.css"></head>
<body><div id="root"></div>
<script>window.publicKey = ${JSON.stringify(keys.publicKey)};</script>
<script type="module" src="/host.js"></script></body></html>`;

// A bodiless request carries its sealed message in this header, and a
// request with a body has this type.
const SEALED = "x-bunnery-encryption";
const MEDIA = "application/vnd.bunnery.encrypted";

/** What reached the API: method, path, sealed or plain, and the CSRF header on a write. */
const seen: string[] = [];
const app = new BunHttpAdapter();
app.use(api.basePath, (req, _res, next) => {
  const sealed = req.get(SEALED) !== null || req.get("content-type") === MEDIA;
  const csrf = req.method === "GET" ? "" : ` csrf=${req.get("x-host-csrf")}`;
  seen.push(`${req.method} ${req.path} ${sealed ? "sealed" : "plain"}${csrf}`);
  next();
});
app.use(
  api.basePath,
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
);
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/host.js", (_req, res) => res.type("js").send(script));
app.get("/admin/security{/*rest}", (_req, res) => res.type("html").send(page));
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

// A plain request is recorded as plain, so the record can tell them apart.
await app.fetch(`${api.basePath}/meta`, { headers: { "x-op": "alice" } });
checkEqual("a plain call is recorded as plain", seen, [
  `GET ${api.basePath}/meta plain`,
]);
seen.length = 0;

// Bob exports the audit log through the same control plane on an adapter of
// its own, without encryptedRoute(): the export is itself an audit entry, so
// the Audit screen has an operator to name.
const direct = new BunHttpAdapter();
direct.use(api.basePath, api.router);
checkEqual(
  "bob's export, an audit entry",
  (
    await direct.fetch(`${api.basePath}/audit/export`, {
      headers: { "x-op": "bob" },
    })
  ).status,
  200,
);

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Waits in the page, up to 15 s, for `expression` to be true. */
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
  step("encryptor and fetch: sealed first, then the host's fetch");

  await view.navigate(`${origin}/admin/security`);
  check(
    "the first screen drew: Analytics",
    await until(
      `${root}?.querySelector("h1")?.textContent.startsWith("Analytics")`,
    ),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  check(
    "every call reached the API sealed",
    seen.length > 0 && seen.every((line) => line.includes(" sealed")),
    seen,
  );
  const traced = await view.evaluate<string[]>("window.traced");
  show("the host's fetch was handed", traced.length);
  check(
    "each went through the host's fetch",
    traced.length > 0 &&
      traced.every((url) => url.startsWith(`${origin}${api.basePath}/`)),
    traced.slice(0, 5),
  );

  /* ---------------------------------------------------------------- */
  step("csrfHeader: the console's own write carries it");

  seen.length = 0;
  await view.navigate(`${origin}/admin/security/audit`);
  check(
    "the audit list names its actor from the directory",
    await until(
      `${root}?.querySelector('[data-testid="audit"] .operator-name')?.textContent.includes("(directory)")`,
    ),
    await view.evaluate(`${root}?.textContent.slice(0, 300)`),
  );
  const writes = seen.filter((line) => line.startsWith("POST "));
  show("the writes", writes);
  check(
    "POST /operators/lookup, sealed, with x-host-csrf",
    writes.some(
      (line) =>
        line.startsWith(`POST ${api.basePath}/operators/lookup sealed csrf=`) &&
        !line.endsWith("csrf=null"),
    ),
    writes,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
