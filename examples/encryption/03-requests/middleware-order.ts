/**
 * Where `encryptedRoute()` goes among an app's other middleware: `cors()`,
 * a rate limit and `compression()` before it, and a reply cache after it.
 *
 * ```bash
 * bun 03-requests/middleware-order.ts
 * ```
 *
 * - **`cors()` before it.** A browser's preflight (`OPTIONS`) is never
 *   encrypted, so `encryptedRoute()` refuses it. Before it, `cors()`
 *   answers the preflight; it allows the headers the page sends,
 *   `content-type` and `x-bunnery-encryption`, by default.
 * - **A rate limit before it.** Opening a request costs the server work. A
 *   limit before it refuses at once, in plain text; one after it opens the
 *   request first, and its `429` goes back encrypted.
 * - **`compression()` anywhere.** It leaves encrypted replies alone:
 *   ciphertext does not compress.
 * - **A reply cache after it.** Before it, nothing is cached (an encrypted
 *   reply is `no-store`). After it, @bunnery/cache keeps the plain reply on
 *   the server, and each client still gets it encrypted.
 */
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import { compression, cors, noopLogger, throttle } from "@bunnery/common";
import type { BunHttpAdapter } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createApp, decryptor, keys } from "../shared/app";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("encryptedRoute() among the other middleware");

const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/** What went over the wire: each reply's status and headers, before it was opened. */
interface Wire {
  status: number;
  type: string | null;
  encoding: string | null;
  cacheControl: string | null;
}

/** An encrypting client of `app`, socket-free, recording each raw reply in `wire`. */
function clientOf(app: BunHttpAdapter, wire: Wire[]) {
  return encryptedFetch(encryptor, {
    fetch: async (request) => {
      const response = await app.fetch(request);
      wire.push({
        status: response.status,
        type: response.headers.get("content-type"),
        encoding: response.headers.get("content-encoding"),
        cacheControl: response.headers.get("cache-control"),
      });
      return response;
    },
  });
}

/** A browser's preflight from another origin, for a POST with the page's headers. */
const preflight = (app: BunHttpAdapter) =>
  app.fetch("http://api.test/api/orders", {
    method: "OPTIONS",
    headers: {
      origin: "https://shop.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type, x-bunnery-encryption",
    },
  });

/* ------------------------------------------------------------------ */
step(
  "cors() before it answers the preflight; after it, the preflight is refused",
);
{
  const right = createApp();
  right.use(cors({ origin: "https://shop.test" }));
  right.use("/api", encryptedRoute(decryptor));
  right.post("/api/orders", (_req, res) => res.json({ ok: true }));
  const answered = await preflight(right);
  show("cors() first", [
    answered.status,
    answered.headers.get("access-control-allow-headers"),
  ]);
  checkEqual("the preflight is answered", answered.status, 204);

  const wrong = createApp();
  wrong.use("/api", encryptedRoute(decryptor));
  wrong.use(cors({ origin: "https://shop.test" }));
  wrong.post("/api/orders", (_req, res) => res.json({ ok: true }));
  const refused = await preflight(wrong);
  show("encryptedRoute() first", refused.status);
  checkEqual(
    "the plain preflight is refused, so the browser never sends the request",
    refused.status >= 400,
    true,
  );
}

/* ------------------------------------------------------------------ */
step("A rate limit before it refuses at once, in plain text");
for (const before of [true, false]) {
  const app = createApp();
  const limit = throttle({ limit: 1, window: "1m", key: () => "one-client" });
  if (before) app.use(limit);
  app.use("/api", encryptedRoute(decryptor));
  if (!before) app.use(limit);
  app.post("/api/orders", (_req, res) => res.json({ ok: true }));
  const wire: Wire[] = [];
  const call = clientOf(app, wire);
  const body = { method: "POST", body: JSON.stringify({ sku: "tea" }) };
  await (await call("http://api.test/api/orders", body)).body?.cancel();
  const limited = await call("http://api.test/api/orders", body);
  await limited.body?.cancel();
  const label = before ? "before" : "after";
  show(`limit ${label}: the second request's reply on the wire`, wire[1]);
  checkEqual(`limit ${label}: the client reads 429`, limited.status, 429);
  checkEqual(
    before
      ? "before: the 429 is plain, answered before anything is opened"
      : "after: the request was opened first, and the 429 goes back encrypted",
    wire[1]?.type === "application/vnd.bunnery.encrypted",
    !before,
  );
}

/* ------------------------------------------------------------------ */
step("compression() leaves an encrypted reply alone");
{
  const text = "a long and repetitive report. ".repeat(200);
  const app = createApp();
  app.use(compression());
  app.get("/plain", (_req, res) => res.send(text));
  app.use("/api", encryptedRoute(decryptor));
  app.get("/api/report", (_req, res) => res.send(text));
  const plain = await app.fetch("http://api.test/plain", {
    headers: { "accept-encoding": "gzip" },
  });
  await plain.body?.cancel();
  checkEqual(
    "a plain reply is compressed",
    plain.headers.get("content-encoding"),
    "gzip",
  );
  const wire: Wire[] = [];
  const report = await clientOf(app, wire)("http://api.test/api/report", {
    headers: { "accept-encoding": "gzip" },
  });
  checkEqual("the encrypted one is not", wire[0]?.encoding ?? null, null);
  checkEqual("and opens whole", await report.text(), text);
}

/* ------------------------------------------------------------------ */
step("A reply cache after it keeps the plain reply on the server");
for (const after of [false, true]) {
  const cache = createCache({ driver: memoryDriver(), logger: noopLogger });
  const app = createApp();
  let runs = 0;
  const cached = cacheResponse(cache, { ttl: 60_000 });
  if (!after) app.use("/api", cached);
  app.use("/api", encryptedRoute(decryptor));
  if (after) app.use("/api", cached);
  app.get("/api/prices", (_req, res) => {
    runs++;
    res.json({ tea: 3, run: runs });
  });
  const wire: Wire[] = [];
  const call = clientOf(app, wire);
  // The cache writes after the reply is sent: wait for it (two seconds at
  // most) before asking again.
  const written = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2_000);
    const off = cache.on("set", () => {
      clearTimeout(timer);
      off();
      resolve();
    });
  });
  const first = (await (await call("http://api.test/api/prices")).json()) as {
    run: number;
  };
  if (after) await written;
  const second = (await (await call("http://api.test/api/prices")).json()) as {
    run: number;
  };
  const label = after ? "after" : "before";
  show(`cache ${label}: what reached the client`, [first, second]);
  checkEqual(
    after
      ? "after: the handler ran once, the second reply came from the cache"
      : "before: nothing is cached, the handler ran twice",
    runs,
    after ? 1 : 2,
  );
  checkEqual(
    `cache ${label}: every reply still went out encrypted, no-store`,
    wire.every((w) => w.cacheControl?.includes("no-store") ?? false),
    true,
  );
  await cache.close();
}

summary();
