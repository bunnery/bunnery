/**
 * `<JobsConsole>`'s transport props, in a host React app: `fetch`,
 * `encryptor`, `headers` and `csrfHeader`, against a management API behind
 * `encryptedRoute()` that takes its CSRF header under another name. Driven
 * in headless Chrome; skips itself without one. Each step is asserted.
 *
 * ```bash
 * bun 07-embed/transport.ts
 * ```
 *
 * - The props are the mount's options: what `mountJobsUi()` takes, the
 *   component takes the same way.
 * - **`encryptor`**: every call is sealed before it leaves, then handed to
 *   **`fetch`**, the host's, which sees only sealed requests.
 * - **`headers`** carries the host's sign-in (here an operator id the API's
 *   `authorize` reads) on every call.
 * - **`csrfHeader`** names the header every write carries, for an API whose
 *   `csrf: { header }` is set: here the queue screen's Pause.
 * - **The API reference's try-it** goes through the same client, so it is
 *   sealed too, although `createJobsApi()`'s document marks no operation
 *   `x-bunnery-encryption`.
 */
import { join } from "node:path";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { button, chromeOrSkip, openView } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("<JobsConsole> with fetch, encryptor, headers and csrfHeader");

const chromePath = chromeOrSkip();

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });

const jobs = new BunJobs({
  namespace: "examples-ui-embed-transport",
  driver: new MemoryDriver(),
});
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

/** The operators `authorize` was asked about: `headers` carries the id. */
const operators = new Set<string>();
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: (req) => {
    const id = req.get("x-op");
    if (id !== null) operators.add(id);
    return id === "ada";
  },
  csrf: { header: "x-host-csrf" },
  limits: { queueCacheMs: 0 },
  logger: noopLogger,
});
// Only for its /mount.css: the console itself is the host's bundle.
const ui = jobsUi({ api, basePath: "/admin/jobs-ui", logger: noopLogger });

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

const page = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/admin/jobs-ui/mount.css"></head>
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
  // The live socket's upgrade carries no request to seal: it is refused
  // below, and the console polls instead.
  if (req.get("upgrade") === null) {
    const sealed =
      req.get(SEALED) !== null || req.get("content-type") === MEDIA;
    const csrf = req.method === "GET" ? "" : ` csrf=${req.get("x-host-csrf")}`;
    seen.push(
      `${req.method} ${req.path.split("?")[0]} ${sealed ? "sealed" : "plain"}${csrf}`,
    );
  }
  next();
});
app.use(
  api.basePath,
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
);
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.get("/host.js", (_req, res) => res.type("js").send(script));
app.get("/admin/jobs{/*rest}", (_req, res) => res.type("html").send(page));
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

// A plain request is recorded as plain, so the record can tell them apart.
await app.fetch(`${api.basePath}/meta`, { headers: { "x-op": "ada" } });
checkEqual("a plain call is recorded as plain", seen, [
  `GET ${api.basePath}/meta plain`,
]);
seen.length = 0;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await jobs.close();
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
const root = `document.querySelector('[data-bun-ui="jobs"]')`;
const QUEUE_ACTIONS = '[role="group"][aria-label="Queue actions"]';

try {
  /* ---------------------------------------------------------------- */
  step("encryptor and fetch: sealed first, then the host's fetch");

  await view.navigate(`${origin}/admin/jobs/queues/emails`);
  check(
    "the queue screen drew, from the API's data",
    await until(`${root}?.querySelector('[data-testid="queue-total"]')`),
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
  checkEqual(
    "headers: authorize saw the host's operator, and only them",
    [...operators],
    ["ada"],
  );

  /* ---------------------------------------------------------------- */
  step("csrfHeader: Pause carries it");

  seen.length = 0;
  check(
    "Pause is offered, and clicked",
    await view.evaluate<boolean>(button(QUEUE_ACTIONS, "Pause", true)),
  );
  check(
    "the screen then offers Resume",
    await view.evaluate<boolean>(button(QUEUE_ACTIONS, "Resume", false)),
  );
  checkEqual(
    "the queue is paused",
    await jobs.queue("emails").isPaused(),
    true,
  );
  const writes = seen.filter((line) => !line.startsWith("GET "));
  show("the writes", writes);
  check(
    "the pause went sealed, with x-host-csrf",
    writes.some(
      (line) =>
        line.includes("/queues/emails/pause sealed csrf=") &&
        !line.endsWith("csrf=null"),
    ),
    writes,
  );

  /* ---------------------------------------------------------------- */
  step("The API reference's try-it: sealed through the host's fetch");

  seen.length = 0;
  await view.navigate(`${origin}/admin/jobs/docs/http/listQueues`);
  const status = await view.evaluate<string | null>(`new Promise((resolve) => {
    const deadline = Date.now() + 20000;
    let clicked = false;
    const poll = () => {
      const panel = document.querySelector('[data-testid="tryit"]');
      const button = panel && [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Send GET");
      if (!clicked && button) { button.click(); clicked = true; }
      const shown = document.querySelector('[data-testid="tryit-status"]');
      if (clicked && shown) return resolve(shown.textContent.trim());
      if (Date.now() > deadline) return resolve(null);
      setTimeout(poll, 50);
    };
    poll();
  })`);
  show("the try-it's status", status);
  check("answered 200", status?.includes("200") === true, status);
  check(
    "the try-it of listQueues reached the API sealed",
    seen.includes(`GET ${api.basePath}/queues sealed`),
    seen,
  );
  check(
    "nothing reached it plain",
    seen.every((line) => line.includes(" sealed")),
    seen,
  );
  check(
    "it went through the host's fetch",
    // The page was loaded afresh, so window.traced holds this page's calls.
    (await view.evaluate<string[]>("window.traced")).some((url) =>
      url.startsWith(`${origin}${api.basePath}/queues`),
    ),
  );
} finally {
  view.close();
  await shutdown();
}

summary();
