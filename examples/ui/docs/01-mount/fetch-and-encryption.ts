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
 */
import { BunHttpAdapter } from "@bunnery/common";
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
} finally {
  view.close();
  await shutdown();
}

summary();
