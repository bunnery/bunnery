/**
 * Behind a proxy that changes the path. The path and the query are sealed in
 * the request and compared with the ones that arrive, so the server has to
 * know what the client called: the option `path`.
 *
 * ```bash
 * bun 03-requests/behind-a-proxy.ts
 * ```
 *
 * - Without it, every request is a `400` with the code `WRONG_ROUTE`: the
 *   first sign of such a proxy.
 * - When the answer has no `?`, the query is still compared with the one that
 *   arrived. For a proxy that changes the query as well, answer it with the
 *   path. What you leave out that way, anyone on the way can change.
 */
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createApp, decryptor, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Behind a proxy that changes the path");

const app = createApp();
/** Answers the page it was asked for. */
const items = app.getInstance();
items.get("/unaware", encryptedRoute(decryptor), (req, res) => {
  res.json({ page: req.query.page });
});
items.get(
  "/items",
  // The client calls /v1/items, and the app gets /items.
  encryptedRoute(decryptor, { path: (req) => `/v1${req.path}` }),
  (req, res) => void res.json({ page: req.query.page, secret: "marker" }),
);
items.get(
  "/tenant",
  // The proxy puts `tenant=…` in front of the client's query.
  encryptedRoute(decryptor, {
    path: (req) =>
      `/v1${req.path}?${req.querystring.replace(/^tenant=\w+&?/, "")}`,
  }),
  (req, res) =>
    void res.json({ page: req.query.page, tenant: req.query.tenant }),
);

const { proxy, close } = await serve(app, {
  // /v1/items?page=2 becomes /items?page=2, and /tenant gets one more value.
  rewrite: (target) =>
    target.replace(/^\/v1/, "").replace(/^\/tenant\??/, "/tenant?tenant=acme&"),
});
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

try {
  step("A route that does not know of the proxy");
  const unaware = await secureFetch(`${proxy.url}/v1/unaware?page=2`);
  checkEqual("refuses the request", unaware.status, 400);
  checkEqual(
    "because it was made for another address",
    ((await unaware.json()) as { code: string }).code,
    "WRONG_ROUTE",
  );

  step("path says what the client called");
  const found = await secureFetch(`${proxy.url}/v1/items?page=2`);
  checkEqual("the route answers", await found.json(), {
    page: "2",
    secret: "marker",
  });
  check("and the proxy does not read the reply", !proxy.saw("marker"));

  step("A proxy that changes the query too");
  const tenant = await secureFetch(`${proxy.url}/v1/tenant?page=2`);
  checkEqual("the handler sees the whole query", await tenant.json(), {
    page: "2",
    tenant: "acme",
  });
} finally {
  await close();
}

summary();
