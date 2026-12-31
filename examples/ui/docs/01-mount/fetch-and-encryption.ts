/**
 * `mountDocsUi()` from `@bunnery/ui/docs/mount` in a page of your own, with
 * the two transport options every mount takes: `fetch`, through which the
 * viewer reads its document (to trace, sign or route it), and `encryptor`,
 * which encrypts that read for a document served behind `encryptedRoute()`
 * of `@bunnery/encryption/http`. Driven in headless Chrome; skips itself
 * without one. Each step is asserted.
 *
 * ```bash
 * bun 01-mount/fetch-and-encryption.ts
 * ```
 *
 * - The mount module is served by the viewer's own router; the page imports
 *   it from `docsUiMountTags()`'s hashed URL.
 * - With `encryptor`, a plain answer is refused by `encryptedFetch()` with a
 *   `PlaintextReplyError` rather than read: the viewer shows its error
 *   screen, never the document.
 * - `encryptedRoute()` answers a viewer mounted without `encryptor` with a
 *   `415`.
 * - **A try-it** from a viewer mounted with `encryptor` is encrypted only
 *   when the document marks its operation `x-bunnery-encryption` (as
 *   `generateOpenApi()` does for a route behind `encryptedRoute()`); an
 *   unmarked operation is tried plain, as its route expects, and answered.
 */
import { BunHttpAdapter, BunRouter } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { docsUi, docsUiMountTags } from "@bunnery/ui/docs";
import { chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { until } from "../../idle/helpers/browser";

title("mountDocsUi() with fetch and encryptor");

const chromePath = chromeOrSkip();

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const shop = {
  openapi: "3.1.0",
  info: { title: "Shop API", version: "1.0.0" },
  paths: {
    "/orders": {
      get: {
        operationId: "listOrders",
        summary: "List orders",
        responses: { 200: { description: "The orders" } },
      },
    },
  },
};

const ui = docsUi({
  document: () => shop,
  basePath: "/docs-viewer",
  logger: () => {},
});
const tags = await docsUiMountTags(ui);

// A bodiless request (the viewer's GET) carries its sealed message in this header.
const SEALED = "x-bunnery-encryption";

/** What reached the document routes: method, path, and whether a sealed message came with it. */
const seen: string[] = [];
const app = new BunHttpAdapter();
app.use((req, _res, next) => {
  if (req.path.startsWith("/documents/"))
    seen.push(
      `${req.method} ${req.path} ${req.get(SEALED) === null ? "plain" : "sealed"}`,
    );
  next();
});
app.use(ui.basePath, ui.router);
// The same document twice: plain, and behind encryptedRoute().
app.get("/documents/plain.json", (_req, res) => res.json(shop));
app.use(
  "/documents/sealed.json",
  encryptedRoute(decryptor, { replay: { store: memoryReplayStore() } }),
);
app.get("/documents/sealed.json", (_req, res) => res.json(shop));

// A ledger whose /sealed routes sit behind encryptedRoute(), so its document
// marks them; its /plain routes do not.
const MARKER = "entry-opened-in-the-page";
const ledgerSeen: string[] = [];
const ledger = new BunRouter();
ledger.use((req, _res, next) => {
  ledgerSeen.push(
    `${req.method} ${req.originalUrl.split("?")[0]} ${req.get(SEALED) === null ? "plain" : "sealed"}`,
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
app.use("/ledger", ledger);

/**
 * A page mounting the viewer at `basePath` (the page's own path: the viewer
 * draws only under its basePath) with `options`.
 */
const page = (
  basePath: string,
  options: string,
) => `<!doctype html><html lang="en"><head>${tags.html}</head>
<body><div id="docs"></div><script type="module">
import { mountDocsUi } from ${JSON.stringify(tags.module.href)};
import { createEncryptor } from "/encryption.js";
window.traced = [];
const traced = (url, init) => { window.traced.push(url); return fetch(url, init); };
mountDocsUi(document.getElementById("docs"), { basePath: ${JSON.stringify(basePath)}, ${options} });
</script></body></html>`;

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

const publicKey = JSON.stringify(keys.publicKey);
app.get("/traced", (_req, res) =>
  res
    .type("html")
    .send(
      page("/traced", `documentUrl: "/documents/plain.json", fetch: traced`),
    ),
);
app.get("/sealed", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/sealed",
        `documentUrl: "/documents/sealed.json", fetch: traced, encryptor: createEncryptor({ publicKeys: ${publicKey} })`,
      ),
    ),
);
app.get("/plain-reply", (_req, res) =>
  res
    .type("html")
    .send(
      page(
        "/plain-reply",
        `documentUrl: "/documents/plain.json", encryptor: createEncryptor({ publicKeys: ${publicKey} })`,
      ),
    ),
);
app.get("/no-encryptor", (_req, res) =>
  res
    .type("html")
    .send(page("/no-encryptor", `documentUrl: "/documents/sealed.json"`)),
);
const ledgerPage = page(
  "/ledger-docs",
  `documentUrl: "/ledger/sealed/openapi.json", encryptor: createEncryptor({ publicKeys: ${publicKey} })`,
);
app.get("/ledger-docs", (_req, res) => res.type("html").send(ledgerPage));
app.get("/ledger-docs/*rest", (_req, res) => res.type("html").send(ledgerPage));
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
};
const view = await openView(chromePath, pageConsole, shutdown);
const shows = (text: string) =>
  `document.getElementById("docs")?.textContent.includes(${JSON.stringify(text)})`;

try {
  /* ---------------------------------------------------------------- */
  step("fetch: the document read through yours");

  await view.navigate(`${origin}/traced`);
  check("the document shows", await until(view, shows("Shop API")));
  check(
    "read through your fetch",
    (await view.evaluate<string[]>("window.traced")).some((url) =>
      url.includes("/documents/plain.json"),
    ),
    await view.evaluate("window.traced"),
  );

  /* ---------------------------------------------------------------- */
  step("encryptor: the read encrypted, the answer opened");

  seen.length = 0;
  await view.navigate(`${origin}/sealed`);
  check(
    "the sealed document shows",
    await until(view, shows("Shop API")),
    await view.evaluate(
      `document.getElementById("docs").textContent.slice(0, 200)`,
    ),
  );
  show("what reached the server", seen);
  check(
    "the server saw a sealed message, not a plain read",
    seen.length > 0 && seen.every((line) => line.endsWith(" sealed")),
    seen,
  );
  check(
    "encrypting first, then handing your fetch the sealed request",
    (await view.evaluate<string[]>("window.traced")).length > 0,
  );

  /* ---------------------------------------------------------------- */
  step("A plain answer to an encrypted read: refused, never shown");

  await view.navigate(`${origin}/plain-reply`);
  check(
    "the viewer's error, not the document",
    await until(
      view,
      `document.querySelector('[data-bun-ui="docs"] [role="alert"], [data-bun-ui="docs"] .error-view')`,
    ),
    await view.evaluate(
      `document.getElementById("docs").textContent.slice(0, 300)`,
    ),
  );
  checkEqual(
    "the document's title is not drawn",
    await view.evaluate<boolean>(shows("List orders")),
    false,
  );

  /* ---------------------------------------------------------------- */
  step("No encryptor, against encryptedRoute(): a 415");

  seen.length = 0;
  await view.navigate(`${origin}/no-encryptor`);
  check(
    "the viewer's error",
    await until(
      view,
      `document.querySelector('[data-bun-ui="docs"] [role="alert"], [data-bun-ui="docs"] .error-view')`,
    ),
  );
  check(
    "the server saw the read plain",
    seen.length > 0 && seen.every((line) => line.endsWith(" plain")),
    seen,
  );
  checkEqual(
    "the route answers a plain read with 415",
    (await app.fetch("/documents/sealed.json")).status,
    415,
  );

  /* ---------------------------------------------------------------- */
  step(
    "encryptor and try-it: a marked operation sealed, an unmarked one plain",
  );

  /** Opens operation `id` in the mounted viewer, sends its try-it, and answers the status shown. */
  const tryOperation = async (id: string) => {
    await view.navigate(`${origin}/ledger-docs/http/${id}`);
    if (!(await until(view, `document.querySelector('[data-testid="tryit"]')`)))
      return "no try-it panel";
    await view.evaluate(
      `document.querySelector('[data-testid="tryit"] button[type=submit]').click()`,
    );
    await until(view, `document.querySelector('[data-testid="tryit-status"]')`);
    return view.evaluate<string>(
      `document.querySelector('[data-testid="tryit-status"]').textContent`,
    );
  };

  ledgerSeen.length = 0;
  const sealedStatus = await tryOperation("getSealedEntries");
  show("what the ledger was sent", ledgerSeen);
  check(
    "the marked try-it answered 200",
    sealedStatus.includes("200"),
    sealedStatus,
  );
  checkEqual(
    "the document read and the marked try-it, both sealed",
    ledgerSeen,
    [
      "GET /ledger/sealed/openapi.json sealed",
      "GET /ledger/sealed/entries sealed",
    ],
  );

  ledgerSeen.length = 0;
  const plainStatus = await tryOperation("getPlainEntries");
  check(
    "the unmarked try-it answered 200",
    plainStatus.includes("200"),
    plainStatus,
  );
  checkEqual(
    "the unmarked try-it went plain",
    ledgerSeen.filter((line) => line.includes("/plain/")),
    ["GET /ledger/plain/entries plain"],
  );
} finally {
  view.close();
  await shutdown();
}

summary();
