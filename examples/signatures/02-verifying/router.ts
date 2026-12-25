/**
 * Verifying signed webhooks on a @bunnery/common router, behind a proxy,
 * with a replay store in the process and one shared by every instance.
 *
 * ```bash
 * bun 02-verifying/router.ts
 * ```
 *
 * - The route checks the body's bytes as received, `req.buffer`, which a
 *   @bunnery/common request keeps by default, and its fields as a `Headers`,
 *   `req.headersObj` (`req.headers` is a plain object, which the check
 *   cannot read).
 * - Behind a proxy that ends TLS, the request arrives as
 *   `http://10.0.0.5:3000/...`. The URL to check is the public origin you
 *   configured with the path and query as received (`req.originalUrl`),
 *   never one built from `Host` or `X-Forwarded-*`, which the client sets.
 * - After the signature, the route claims the nonce for `nonceTtlMs` and
 *   answers `signature-replay` to a copy.
 * - `memoryReplayStore({ max })` throws when it is full of live ids rather
 *   than forget one: the route answers 503, and never lets the request
 *   through.
 * - `replayStore(cache)` counts ids with a @bunnery/cache cache's
 *   `increment`, so two instances of the API refuse each other's copies.
 *   Here both use one memory driver; in production, a Redis that does not
 *   evict keys.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { createCache, memoryDriver } from "@bunnery/cache";
import { BunRouter } from "@bunnery/common";
import { signRequest } from "@bunnery/signatures";
import type { ReplayStore } from "@bunnery/signatures";
import {
  memoryReplayStore,
  replayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("signed webhooks on a router");

const PUBLIC_ORIGIN = "https://hooks.example.com";
const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const partnerKey = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
  format: "jwk",
});

/** One instance of the API, with its own replay store. */
function api(replay: ReplayStore) {
  const app = new BunRouter();
  app.post("/payments", async (req, res) => {
    const result = verifyRequestSignature(
      {
        method: req.method,
        url: `${PUBLIC_ORIGIN}${req.originalUrl}`,
        headers: req.headersObj,
        body: req.buffer ?? null,
      },
      {
        alg: "ed25519",
        keys: (keyId) => (keyId === "partner-1" ? partnerKey : undefined),
      },
    );
    if (!result.ok)
      return res.status(401).json({ code: result.code, detail: result.detail });
    let first: boolean;
    try {
      first = await replay.claim(
        `sig:${result.keyId}:${result.nonce}`,
        result.nonceTtlMs,
      );
    } catch {
      return res.status(503).json({ code: "replay-store-unavailable" });
    }
    if (!first) return res.status(401).json({ code: "signature-replay" });
    return res.json({ accepted: true, from: result.keyId });
  });
  return app;
}

/** A webhook signed for the public URL. */
const webhook = (amount: number) =>
  signRequest(
    new Request(`${PUBLIC_ORIGIN}/payments?attempt=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "payment.settled", amount }),
    }),
    { alg: "ed25519", key: keys.privateKey, keyId: "partner-1" },
  );

/**
 * Sends `signed` to `app` as the proxy forwards it, to its internal address;
 * `body` replaces its body, as a change on the way would.
 */
async function deliver(app: BunRouter, signed: Request, body?: string) {
  const forwarded = new Request(
    signed.url.replace(PUBLIC_ORIGIN, "http://10.0.0.5:3000"),
    {
      method: signed.method,
      headers: signed.headers,
      body: body ?? (await signed.clone().arrayBuffer()),
    },
  );
  const response = await app.fetch(forwarded);
  return { status: response.status, body: await response.json() };
}

/* ------------------------------------------------------------------ */
step("one instance, the replay store in the process");
const one = api(memoryReplayStore());
const first = await webhook(1250);
const answer = await deliver(one, first);
show("the first delivery", answer);
checkEqual("accepted, checked against the public URL", answer, {
  status: 200,
  body: { accepted: true, from: "partner-1" },
});
checkEqual("the same request again: a replay", await deliver(one, first), {
  status: 401,
  body: { code: "signature-replay" },
});
checkEqual(
  "the body changed on the way",
  (
    (
      await deliver(
        one,
        first,
        JSON.stringify({ event: "payment.settled", amount: 999_999 }),
      )
    ).body as { code: string }
  ).code,
  "signature-digest",
);

/* ------------------------------------------------------------------ */
step("a full memory store refuses rather than forgets");
const small = api(memoryReplayStore({ max: 2 }));
const statuses: number[] = [];
for (let i = 0; i < 3; i++)
  statuses.push((await deliver(small, await webhook(100 + i))).status);
show("three webhooks, a store of two", statuses);
checkEqual("the third is a 503, not let through", statuses, [200, 200, 503]);

/* ------------------------------------------------------------------ */
step("two instances, one store on @bunnery/cache");
const cache = createCache({ driver: memoryDriver(), logger: () => {} });
const a = api(replayStore(cache));
const b = api(replayStore(cache));
const shared = await webhook(4200);
checkEqual("instance A accepts it", (await deliver(a, shared)).status, 200);
checkEqual("the copy sent to instance B: a replay", await deliver(b, shared), {
  status: 401,
  body: { code: "signature-replay" },
});
const alone = api(memoryReplayStore());
checkEqual(
  "an instance with its own store would have let it through",
  (await deliver(alone, shared)).status,
  200,
);

await cache.close();
summary();
