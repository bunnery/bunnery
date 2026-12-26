/**
 * The served docs viewer with `encryption`: `docsUi({ document, encryption })`
 * over an API whose sealed routes sit behind `encryptedRoute()` of
 * `@bunnery/encryption/http`. Driven in headless Chrome; skips itself
 * without one. Each step is asserted.
 *
 * ```bash
 * bun 05-served/encryption.ts
 * ```
 *
 * - **A document read from a URL** is encrypted: its bodiless GET carries
 *   the sealed message in `x-bunnery-encryption`.
 * - **A try-it** is encrypted only when the document marks its operation
 *   `x-bunnery-encryption`, which `encryptedRoute()` records and
 *   `generateOpenApi()` carries per operation. An unmarked operation is tried
 *   plain, as its route expects, and answered `200`.
 * - **A thunk's document** (`document: () => doc`) is served by the viewer's
 *   own router as `document.json`, plain; its marked try-its are still
 *   encrypted.
 * - **The negative control**: the same document with the marks taken out.
 *   The sealed operation's try-it then goes plain and `encryptedRoute()`
 *   refuses it with `415`.
 */
import { BunHttpAdapter, BunRouter, noopLogger } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { docsUi } from "@bunnery/ui/docs";
import { until } from "../../idle/helpers/browser";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("docsUi({ encryption }): the document and the marked try-its sealed");

const chromePath = chromeOrSkip();

const SEALED = "x-bunnery-encryption";
const MEDIA = "application/vnd.bunnery.encrypted";
/** A value only an opened answer shows. */
const MARKER = "entry-opened-in-the-page";

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });

/** What the ledger API was sent: method, path, and sealed or plain. */
const seen: string[] = [];
const ledger = new BunRouter({ logger: noopLogger });
ledger.use((req, _res, next) => {
  seen.push(
    `${req.method} ${req.originalUrl.split("?")[0]} ${
      req.get(SEALED) !== null || req.get("content-type") === MEDIA
        ? "sealed"
        : "plain"
    }`,
  );
  next();
});
ledger.use("/sealed", encryptedRoute(decryptor));
ledger.get("/sealed/entries", (_req, res) => res.json([{ name: MARKER }]));
ledger.get("/plain/entries", (_req, res) => res.json([{ name: MARKER }]));
const ledgerDocument = generateOpenApi(ledger, {
  title: "Ledger",
  version: "1.0.0",
  servers: [{ url: "/ledger" }],
}).document;
ledger.get("/sealed/openapi.json", (_req, res) => res.json(ledgerDocument));

/** The operation ids the document marks for encryption. */
const marked = Object.values(ledgerDocument.paths ?? {}).flatMap((item) =>
  Object.values(item as Record<string, Record<string, unknown>>)
    .filter((operation) => operation[SEALED] !== undefined)
    .map((operation) => operation.operationId),
);
show("operations the document marks", marked);
check(
  "the sealed route is marked, the plain one is not",
  marked.includes("getSealedEntries") && !marked.includes("getPlainEntries"),
  marked,
);

// The same document with every mark taken out: the negative control.
const unmarkedDocument = JSON.parse(
  JSON.stringify(ledgerDocument, (key, value: unknown) =>
    key === SEALED ? undefined : value,
  ),
) as typeof ledgerDocument;

const encryption = { publicKeys: keys.publicKey };
const viewers = {
  url: docsUi({
    document: "/ledger/sealed/openapi.json",
    basePath: "/docs",
    encryption,
    logger: () => {},
  }),
  thunk: docsUi({
    document: () => ledgerDocument,
    basePath: "/docs-thunk",
    encryption,
    logger: () => {},
  }),
  unmarked: docsUi({
    document: () => unmarkedDocument,
    basePath: "/docs-unmarked",
    encryption,
    logger: () => {},
  }),
};

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use("/ledger", ledger);
for (const viewer of Object.values(viewers))
  app.use(viewer.basePath, viewer.router);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

checkEqual(
  "a plain request to the sealed route is refused",
  (await app.fetch("/ledger/sealed/entries")).status,
  415,
);

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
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
  step("A document from its URL, and a marked operation's try-it");

  seen.length = 0;
  const sealedStatus = await tryOperation("/docs", "getSealedEntries");
  show("what the ledger was sent", seen);
  check("answered 200", sealedStatus.includes("200"), sealedStatus);
  check("the answer opened in the page", await answerShowsMarker());
  checkEqual("the document read and the try-it, both sealed", seen, [
    "GET /ledger/sealed/openapi.json sealed",
    "GET /ledger/sealed/entries sealed",
  ]);

  /* ---------------------------------------------------------------- */
  step("An unmarked operation's try-it: sent plain, and answered");

  seen.length = 0;
  const plainStatus = await tryOperation("/docs", "getPlainEntries");
  check("answered 200", plainStatus.includes("200"), plainStatus);
  check("its answer shown", await answerShowsMarker());
  checkEqual(
    "the try-it was plain",
    seen.filter((line) => line.includes("/plain/")),
    ["GET /ledger/plain/entries plain"],
  );

  /* ---------------------------------------------------------------- */
  step("A thunk's document: served by the viewer, plain; the try-it sealed");

  seen.length = 0;
  const thunkDocument = await app.fetch("/docs-thunk/document.json");
  checkEqual(
    "document.json is plain JSON",
    thunkDocument.headers.get("content-type")?.split(";")[0],
    "application/json",
  );
  const thunkStatus = await tryOperation("/docs-thunk", "getSealedEntries");
  check("answered 200", thunkStatus.includes("200"), thunkStatus);
  checkEqual("the ledger saw only the sealed try-it", seen, [
    "GET /ledger/sealed/entries sealed",
  ]);

  /* ---------------------------------------------------------------- */
  step("Negative control: the marks taken out, the try-it goes plain");

  seen.length = 0;
  const unmarkedStatus = await tryOperation(
    "/docs-unmarked",
    "getSealedEntries",
  );
  check("refused 415", unmarkedStatus.includes("415"), unmarkedStatus);
  checkEqual("sent plain", seen, ["GET /ledger/sealed/entries plain"]);
} finally {
  view.close();
  await shutdown();
}

summary();
