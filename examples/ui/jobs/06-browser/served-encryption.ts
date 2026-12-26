/**
 * A served jobs UI whose page encrypts its calls: `jobsUi({ encryption })`
 * in front of an API behind `encryptedRoute()` of `@bunnery/encryption/http`,
 * with `audience`, and the refusals at start-up (on `securityUi()` too).
 * Drives headless Chrome; skips visibly without it.
 *
 * ```bash
 * bun 06-browser/served-encryption.ts
 * ```
 *
 * - The page carries the decryptor's public key in its configuration, and
 *   every call it makes to the API is a sealed message (a bodiless GET
 *   carries it in `x-bunnery-encryption`, a body is
 *   `application/vnd.bunnery.encrypted`), every answer opened in the page.
 * - `audience` is named on every request; a decryptor checking another
 *   refuses them, so the screens show the error, never the data.
 * - A key that does not read is the UI's `ConfigError` when it is created,
 *   not a failure in the browser.
 * - **The API reference's try-it stays sealed**, served and mounted with
 *   `encryptor`: the console sends it through its own client, so it is
 *   encrypted although `createJobsApi()`'s document marks no operation
 *   `x-bunnery-encryption` (the docs viewer alone encrypts only marked
 *   operations).
 */
import { BunHttpAdapter } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import type { EncryptionKeys } from "@bunnery/encryption/server";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { generateKeyPairSync } from "node:crypto";
import { jobsUi, jobsUiMountTags } from "@bunnery/ui/jobs";
import { securityUi } from "@bunnery/ui/security";
import { until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../shared/browser";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { parseShell } from "../shared/shell";

title("A served page that encrypts its calls (encryption)");

const CONFIG = { name: "ConfigError" } as const;
const SEALED = "x-bunnery-encryption";
const MEDIA = "application/vnd.bunnery.encrypted";

/* ------------------------------------------------------------------ */
step("Refusals when the UI is created");

const jobs = new BunJobs({
  namespace: "examples-ui-served-encryption",
  driver: new MemoryDriver(),
});
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
});

await checkRejects(
  "jobsUi: a public key that does not read",
  () => jobsUi({ api, encryption: { publicKeys: "bxp1.not-a-key" } }),
  CONFIG,
);
const securityApi = createSecurityApi({
  store: memoryStore(),
  basePath: "/security-api",
  authenticate: () => ({ id: "alice", name: "alice" }),
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  logger: () => {},
});
await checkRejects(
  "securityUi: the same",
  () =>
    securityUi({
      api: securityApi,
      encryption: { publicKeys: "bxp1.not-a-key" },
      logger: () => {},
    }),
  CONFIG,
);
const keys: EncryptionKeys = generateEncryptionKeys();
await checkRejects(
  "an empty audience",
  () =>
    jobsUi({ api, encryption: { publicKeys: keys.publicKey, audience: "" } }),
  CONFIG,
);
check(
  "securityUi takes a good key",
  securityUi({
    api: securityApi,
    basePath: "/security",
    encryption: { publicKeys: keys.publicKey },
    logger: () => {},
  }).basePath === "/security",
);

/* ------------------------------------------------------------------ */
step(
  "jobsUi({ encryption: { publicKeys, audience } }) in front of encryptedRoute()",
);

const chromePath = chromeOrSkip();

/** What reached the API: method, path, sealed or plain. */
const seen: string[] = [];
const app = new BunHttpAdapter();
app.use((req, _res, next) => {
  if (req.path.startsWith(api.basePath) || req.path.startsWith("/other-api"))
    seen.push(
      `${req.method} ${req.path.split("?")[0]} ${
        req.get(SEALED) !== null || req.get("content-type") === MEDIA
          ? "sealed"
          : "plain"
      }`,
    );
  next();
});
const decryptor = createDecryptor({
  keys: keys.privateKey,
  audience: "shop-admin",
});
app.use(
  api.basePath,
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
);
app.use(api.basePath, api.router);

const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  encryption: { publicKeys: keys.publicKey, audience: "shop-admin" },
  logger: () => {},
});
// The same UI naming another audience than the decryptor checks.
const wrong = jobsUi({
  api,
  basePath: "/admin/wrong",
  encryption: { publicKeys: keys.publicKey, audience: "another-app" },
  logger: () => {},
});
app.use(ui.basePath, ui.router);
app.use(wrong.basePath, wrong.router);

// The same console mounted in a page of your own, with createEncryptor() of
// @bunnery/encryption bundled for the page as an app would.
const tags = await jobsUiMountTags(ui);
const encryptionBuild = await Bun.build({
  entrypoints: [Bun.resolveSync("@bunnery/encryption", import.meta.dir)],
  target: "browser",
});
if (!encryptionBuild.success)
  throw new AggregateError(
    encryptionBuild.logs,
    "@bunnery/encryption did not build",
  );
const encryptionScript = await encryptionBuild.outputs[0].text();
app.get("/encryption.js", (_req, res) => res.type("js").send(encryptionScript));
const mountedPage = `<!doctype html><html lang="en"><head>${tags.html}</head>
<body><div id="jobs"></div><script type="module">
import { mountJobsUi } from ${JSON.stringify(tags.module.href)};
import { createEncryptor } from "/encryption.js";
const config = ${JSON.stringify(ui.config)};
mountJobsUi(document.getElementById("jobs"), {
  ...config,
  basePath: "/host/jobs",
  encryptor: createEncryptor({ publicKeys: ${JSON.stringify(keys.publicKey)}, audience: "shop-admin" }),
});
</script></body></html>`;
app.get("/host/jobs{/*rest}", (_req, res) =>
  res.type("html").send(mountedPage),
);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const config = parseShell(await (await app.fetch(ui.basePath)).text()).config;
checkEqual(
  "the page carries the public key and the audience",
  config.encryption,
  { publicKeys: keys.publicKey, audience: "shop-admin" },
);
seen.length = 0;
checkEqual(
  "a plain request to the API is refused",
  (await app.fetch(`${api.basePath}/queues`)).status,
  415,
);
// So the record below can tell the two apart.
checkEqual("and recorded as plain", seen, [`GET ${api.basePath}/queues plain`]);

/** Page-side: clicks the try-it's "Send GET" once it shows, then resolves the status it shows, or `null` after 20 s. */
const SEND_TRY_IT = `new Promise((resolve) => {
  const deadline = Date.now() + 20000;
  let clicked = false;
  const poll = () => {
    const panel = document.querySelector('[data-testid="tryit"]');
    const button = panel && [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Send GET");
    if (!clicked && button) { button.click(); clicked = true; }
    const status = document.querySelector('[data-testid="tryit-status"]');
    if (clicked && status) return resolve(status.textContent.trim());
    if (Date.now() > deadline) return resolve(null);
    setTimeout(poll, 50);
  };
  poll();
})`;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

try {
  seen.length = 0;
  await view.navigate(`${origin}/admin/jobs/queues`);
  check(
    "the queue the API holds is drawn",
    await until(view, `document.body.textContent.includes("emails")`),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  show("what reached the API", seen);
  check(
    "every call the page made was sealed",
    seen.length > 0 && seen.every((line) => line.endsWith(" sealed")),
    seen,
  );

  /* ---------------------------------------------------------------- */
  step(
    "The API reference's try-it, served: sealed though the document has no marks",
  );

  // Read from the API's own router, past the app's encryptedRoute().
  const apiDocument = await (await api.router.fetch("/openapi.json")).text();
  check(
    "createJobsApi()'s document marks no operation x-bunnery-encryption",
    !apiDocument.includes(SEALED),
  );
  seen.length = 0;
  await view.navigate(`${origin}/admin/jobs/docs/http/listQueues`);
  const servedStatus = await view.evaluate<string | null>(SEND_TRY_IT);
  show("the try-it's status", servedStatus);
  check("answered 200", servedStatus?.includes("200") === true, servedStatus);
  check(
    "the try-it of listQueues reached the API sealed",
    seen.includes(`GET ${api.basePath}/queues sealed`),
    seen,
  );
  check(
    "and nothing reached it plain",
    seen.every((line) => line.endsWith(" sealed")),
    seen,
  );

  /* ---------------------------------------------------------------- */
  step("The same, mounted with encryptor");

  seen.length = 0;
  await view.navigate(`${origin}/host/jobs/docs/http/listQueues`);
  const mountedStatus = await view.evaluate<string | null>(SEND_TRY_IT);
  check("answered 200", mountedStatus?.includes("200") === true, mountedStatus);
  check(
    "the mounted try-it reached the API sealed",
    seen.includes(`GET ${api.basePath}/queues sealed`),
    seen,
  );
  check(
    "and nothing reached it plain",
    seen.length > 0 && seen.every((line) => line.endsWith(" sealed")),
    seen,
  );

  /* ---------------------------------------------------------------- */
  step("Another audience: refused by the decryptor, the data never shown");

  seen.length = 0;
  await view.navigate(`${origin}/admin/wrong/queues`);
  check(
    "the screen shows an error",
    await until(view, `document.querySelector('[role="alert"]')`),
    await view.evaluate(`document.body.textContent.slice(0, 300)`),
  );
  checkEqual(
    "and not the queue",
    await view.evaluate<boolean>(
      `[...document.querySelectorAll("main a, main td")].some((el) => el.textContent.trim() === "emails")`,
    ),
    false,
  );
  check(
    "its calls were still sealed",
    seen.every((line) => line.endsWith(" sealed")),
    seen,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
