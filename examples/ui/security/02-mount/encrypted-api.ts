/**
 * `mountSecurityUi()` with `encryptor`, against a control plane behind
 * `encryptedRoute()` of `@bunnery/encryption/http`: every call the console
 * makes is encrypted, and one mounted without it is refused. Driven in
 * headless Chrome; skips itself without one. Each step is asserted.
 *
 * ```bash
 * bun 02-mount/encrypted-api.ts
 * ```
 *
 * - **With `encryptor`** (what `createEncryptor()` of `@bunnery/encryption`
 *   returns), each request the console makes is sealed first and handed to
 *   its `fetch`, and each answer opened: the server sees no call in plain
 *   text, and the console draws its screens as usual.
 * - That covers the live stream (`GET /live`) and the audit export
 *   (`GET /audit/export`) as well as the screens' calls.
 * - **Without it**, `encryptedRoute()` answers the console's first call with
 *   `415`, and the console shows its error, never a screen of data.
 * - **The API reference** (`/api`) reads the API's document sealed too, and
 *   is read-only: no Send on any operation.
 * - The step-up page the console opens is a page of its own, and is not
 *   encrypted.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityUi, securityUiMountTags } from "@bunnery/ui/security";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("mountSecurityUi() with encryptor, against an encrypted API");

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
const ui = securityUi({ api, basePath: "/admin/security", logger: () => {} });
const tags = await securityUiMountTags(ui);

// A bodiless request (a GET) carries its sealed message in this header.
const SEALED = "x-bunnery-encryption";

/** What reached the API, by the page that called: method, path, and whether it was sealed. */
const seen: Record<string, string[]> = {};
const app = new BunHttpAdapter();
app.use(api.basePath, (req, _res, next) => {
  // The host page that called: /host/sealed or /host/plain, whatever screen.
  const from = new URL(req.get("referer") ?? "http://x/").pathname
    .split("/")
    .slice(0, 3)
    .join("/");
  const sealed =
    req.get(SEALED) !== null ||
    req.get("content-type") === "application/vnd.bunnery.encrypted";
  (seen[from] ??= []).push(
    `${req.method} ${req.path} ${sealed ? "sealed" : "plain"}`,
  );
  next();
});
// Every call to the API is opened here first, and its answer encrypted.
app.use(
  api.basePath,
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
);
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

// createEncryptor() of @bunnery/encryption, bundled for the page as an app would.
const encryption = await Bun.build({
  entrypoints: [Bun.resolveSync("@bunnery/encryption", import.meta.dir)],
  target: "browser",
});
if (!encryption.success)
  throw new AggregateError(
    encryption.logs,
    "@bunnery/encryption did not build",
  );
const encryptionScript = await encryption.outputs[0].text();
app.get("/encryption.js", (_req, res) => res.type("js").send(encryptionScript));

/** The host's page at `path`, mounting the console with `options`. */
const page = (
  path: string,
  options: string,
) => `<!doctype html><html lang="en"><head>${tags.html}</head>
<body><div id="console"></div><script type="module">
import { mountSecurityUi } from ${JSON.stringify(tags.module.href)};
import { createEncryptor } from "/encryption.js";
window.traced = [];
const traced = (url, init) => { window.traced.push(String(url)); return fetch(url, init); };
mountSecurityUi(document.getElementById("console"), {
  apiBase: ${JSON.stringify(api.basePath)},
  basePath: ${JSON.stringify(path)},
  headers: () => ({ "x-op": "alice" }),
  fetch: traced,
  ${options}
});
</script></body></html>`;

const publicKey = JSON.stringify(keys.publicKey);
app.get("/host/sealed{/*rest}", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/host/sealed",
        `encryptor: createEncryptor({ publicKeys: ${publicKey} }),`,
      ),
    ),
);
app.get("/host/plain{/*rest}", (_req, res) =>
  res.type("html").send(page("/host/plain", "")),
);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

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
const text = () =>
  view.evaluate<string>(
    `(${root}?.textContent ?? document.body.textContent).slice(0, 300)`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("encryptor: every call sealed, the screens drawn");

  await view.navigate(`${origin}/host/sealed`);
  check(
    "the first screen drew: Analytics",
    await until(
      `${root}?.querySelector("h1")?.textContent.startsWith("Analytics")`,
    ),
    await text(),
  );
  show(
    "its heading",
    await view.evaluate(`${root}.querySelector("h1").textContent`),
  );
  const sealedPage = seen["/host/sealed"] ?? [];
  show("what reached the API, the first five", sealedPage.slice(0, 5));
  check(
    "the API saw calls, every one sealed",
    sealedPage.length > 0 &&
      sealedPage.every((line) => line.endsWith(" sealed")),
    sealedPage,
  );
  check(
    "each went through the page's fetch, after it was sealed",
    (await view.evaluate<string[]>("window.traced")).length > 0,
  );

  /** Whether the encrypted page's calls include `line` yet (up to 15 s). */
  const called = async (line: string) => {
    for (let waited = 0; waited < 15_000; waited += 100) {
      if ((seen["/host/sealed"] ?? []).some((entry) => entry.startsWith(line)))
        return true;
      await Bun.sleep(100);
    }
    return false;
  };
  check(
    "the live stream too: GET /live, sealed",
    await called(`GET ${api.basePath}/live sealed`),
    [...new Set(seen["/host/sealed"])],
  );

  /* ---------------------------------------------------------------- */
  step("The audit export, encrypted the same way");

  await view.navigate(`${origin}/host/sealed/audit`);
  check(
    "the Audit screen drew, with its export",
    await until(`${root}?.querySelector('[data-testid="audit-export"]')`),
    await text(),
  );
  await view.evaluate(
    `${root}.querySelector('[data-testid="audit-export"]').click()`,
  );
  check(
    "the export finished",
    await until(
      `${root}.querySelector('[data-testid="audit-export-outcome"]')`,
    ),
  );
  const outcome = await view.evaluate<string>(
    `${root}.querySelector('[data-testid="audit-export-outcome"]').textContent`,
  );
  show("its outcome", outcome);
  check("downloaded, not failed", !/fail|could not/i.test(outcome), outcome);
  check(
    "GET /audit/export reached the API sealed",
    await called(`GET ${api.basePath}/audit/export sealed`),
    [...new Set(seen["/host/sealed"])],
  );

  /* ---------------------------------------------------------------- */
  step("The API reference: its document read sealed, and no Send");

  // An operation of the API's own document, read here without a socket.
  const apiDocument = (await (
    await api.router.fetch("/openapi.json")
  ).json()) as {
    paths: Record<string, Record<string, { operationId?: string }>>;
  };
  const operationId = Object.values(apiDocument.paths)
    .flatMap((methods) => Object.values(methods))
    .map((operation) => operation.operationId)
    .find((id) => id !== undefined)!;
  show("an operation", operationId);
  await view.navigate(`${origin}/host/sealed/api/http/${operationId}`);
  check(
    "the operation is drawn",
    await until(
      `${root}?.querySelector("h1, h2")?.textContent.length > 0 && !${root}.querySelector(".spinner")`,
    ),
    await text(),
  );
  check(
    "the document was read sealed",
    await called(`GET ${api.basePath}/openapi.json sealed`),
    [...new Set(seen["/host/sealed"])],
  );
  checkEqual(
    "and it offers no Send: the reference is read-only",
    await view.evaluate<string[]>(
      `[...${root}.querySelectorAll("button")].map((b) => b.textContent.trim()).filter((t) => /^Send/.test(t))`,
    ),
    [],
  );

  /* ---------------------------------------------------------------- */
  step("No encryptor: refused with 415, and the console says so");

  await view.navigate(`${origin}/host/plain`);
  check(
    "the console shows the refusal's code, not a screen",
    await until(
      `${root}?.textContent.includes("Error code ENCRYPTION_REQUIRED")`,
    ),
    await text(),
  );
  const plainPage = seen["/host/plain"] ?? [];
  show("what reached the API", plainPage);
  show("what the console says", await text());
  check(
    "the API saw plain calls only",
    plainPage.length > 0 && plainPage.every((line) => line.endsWith(" plain")),
    plainPage,
  );
  checkEqual(
    "encryptedRoute() answers a plain call with 415",
    (await app.fetch(`${api.basePath}/meta`, { headers: { "x-op": "alice" } }))
      .status,
    415,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
