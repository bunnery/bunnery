/**
 * The docs viewer over a management API's own document: `docsUi({ document:
 * "<api>/openapi.json", encryption })` beside `createJobsApi({ encrypted:
 * true })`, the API behind an app-level `encryptedRoute()` of
 * `@bunnery/encryption/http`. Driven in headless Chrome; skips itself
 * without one. Each step is asserted.
 *
 * ```bash
 * bun 05-served/management-api.ts
 * ```
 *
 * - **The API's own document** cannot see an `encryptedRoute()` the app puts
 *   in front of the API's router. `encrypted: true` marks its operations
 *   `x-bunnery-encryption` all the same, so the viewer encrypts their
 *   try-its, and the API answers them.
 * - **The negative control**: the same API without `encrypted`. Its document
 *   marks nothing, the viewer sends the try-it plain, and `encryptedRoute()`
 *   refuses it with `415`.
 */
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import type { OpenApiDocument } from "@bunnery/jobs";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { docsUi } from "@bunnery/ui/docs";
import { until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("docsUi() over createJobsApi({ encrypted: true })'s own document");

const chromePath = chromeOrSkip();

const SEALED = "x-bunnery-encryption";
const MEDIA = "application/vnd.bunnery.encrypted";
/** A queue only an opened answer names. */
const MARKER = "invoices-opened-in-the-page";

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const jobs = new BunJobs({
  namespace: "docs-example",
  driver: new MemoryDriver(),
});
await jobs.queue(MARKER).add("send", { to: "ada@example.com" });

/** What the APIs were sent: method, path, and sealed or plain. */
const seen: string[] = [];
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use((req, _res, next) => {
  seen.push(
    `${req.method} ${req.originalUrl.split("?")[0]} ${
      req.get(SEALED) !== null || req.get("content-type") === MEDIA
        ? "sealed"
        : "plain"
    }`,
  );
  next();
});

const encryption = { publicKeys: keys.publicKey };
/** An API behind an app-level encryptedRoute(), and a viewer of its own document. */
function mount(basePath: string, encrypted: boolean) {
  const api = createJobsApi({
    jobs,
    basePath,
    allowUnauthenticated: true,
    websocket: false,
    logger: () => {},
    ...(encrypted ? { encrypted: true } : {}),
  });
  app.use(api.basePath, encryptedRoute(decryptor));
  app.use(api.basePath, api.router);
  const viewer = docsUi({
    document: `${api.basePath}/openapi.json`,
    basePath: `${api.basePath}-docs`,
    encryption,
    logger: () => {},
  });
  app.use(viewer.basePath, viewer.router);
  return { api, viewer };
}
const marked = mount("/marked-api", true);
const unmarked = mount("/unmarked-api", false);

/** Whether a document marks `GET /queues`. */
const marksQueues = (document: OpenApiDocument) =>
  SEALED in
  (document.paths as Record<string, Record<string, Record<string, unknown>>>)[
    "/queues"
  ].get;
show("encrypted: true marks GET /queues", marksQueues(marked.api.openapi()));
check("the marked API's document marks it", marksQueues(marked.api.openapi()));
check("the control's document does not", !marksQueues(unmarked.api.openapi()));

await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

checkEqual(
  "a plain request to the API is refused",
  (await app.fetch("/marked-api/queues")).status,
  415,
);

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** Opens operation `id` under `base`, sends it from the try-it panel, and answers the status shown. */
async function tryOperation(base: string, id: string): Promise<string> {
  await view.navigate(`${origin}${base}/http/${id}`);
  if (!(await until(view, `document.querySelector('[data-testid="tryit"]')`)))
    return "no try-it panel";
  await view.evaluate(
    `document.querySelector('[data-testid="tryit"] button[type=submit]').click()`,
  );
  await until(view, `document.querySelector('[data-testid="tryit-status"]')`);
  return view.evaluate<string>(
    `document.querySelector('[data-testid="tryit-status"]').textContent`,
  );
}

/** Whether the try-it answer, every level opened, shows the marker. */
const answerShowsMarker = () =>
  until(
    view,
    `(() => {
      const result = document.querySelector('[data-testid="tryit-result"]');
      for (const toggle of result?.querySelectorAll('[aria-expanded="false"]') ?? []) toggle.click();
      return result?.textContent.includes(${JSON.stringify(MARKER)});
    })()`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("The viewer reads the API's document, and seals the marked try-it");

  seen.length = 0;
  const sealedStatus = await tryOperation("/marked-api-docs", "listQueues");
  show("what the API was sent", seen);
  check("answered 200", sealedStatus.includes("200"), sealedStatus);
  check("the answer opened in the page", await answerShowsMarker());
  checkEqual(
    "the document read and the try-it, both sealed",
    seen.filter((line) => line.includes("/marked-api/")),
    ["GET /marked-api/openapi.json sealed", "GET /marked-api/queues sealed"],
  );

  /* ---------------------------------------------------------------- */
  step("Negative control: the same API without encrypted, the try-it plain");

  seen.length = 0;
  const plainStatus = await tryOperation("/unmarked-api-docs", "listQueues");
  check("refused 415", plainStatus.includes("415"), plainStatus);
  checkEqual(
    "the try-it was sent plain",
    seen.filter((line) => line.startsWith("GET /unmarked-api/queues")),
    ["GET /unmarked-api/queues plain"],
  );
} finally {
  view.close();
  await shutdown();
}

summary();
