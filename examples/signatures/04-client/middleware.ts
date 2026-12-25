/**
 * The @bunnery/client middleware: every call signed, proved or digested,
 * each attempt afresh.
 *
 * ```bash
 * bun 04-client/middleware.ts
 * ```
 *
 * - `signRequests(options)` signs each request with `signRequest()`. Put it
 *   last: a middleware after it that changes a covered header or the URL
 *   breaks the signature, as the example shows.
 * - `dpop({ key })` adds a DPoP proof. A call with `Authorization: Bearer
 *   <token>` (here from the client's `auth`, which runs before any
 *   middleware) goes out as `Authorization: DPoP <token>`, its proof bound to
 *   the token.
 * - Both run on every attempt, so a retry carries a new nonce and a new
 *   proof, and a server that claims them accepts the retry.
 * - `withContentDigest()` adds only a `Content-Digest`, for a client that
 *   does not sign; `verifyContentDigest()` is the server's check of it.
 * - The server here is a @bunnery/common router reached without a socket,
 *   through the client's `fetch`.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { createClient } from "@bunnery/client";
import type { ClientMiddleware } from "@bunnery/client";
import { BunRouter } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import {
  dpop,
  signRequests,
  withContentDigest,
} from "@bunnery/signatures/client";
import {
  memoryReplayStore,
  verifyContentDigest,
  verifyDpopProof,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("signing, proving and digesting a client's calls");

const ORIGIN = "https://api.example.com";
const ACCESS_TOKEN = "demo-access-token-not-a-real-secret";

const signing = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const partnerKey = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", signing.publicKey)) as JsonWebKey,
  format: "jwk",
});
const dpopKeys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;

/* ------------------------------------------------------------------ */
// The server: a signature and a DPoP proof on every order, each claimed once;
// the first attempt of each order is answered 503, so the client retries.
const replay = memoryReplayStore();
const seen: { nonce: string; jti: string; authorization: string }[] = [];
const attempts = new Map<string, number>();

/** The URL the client addressed. */
const urlOf = (req: BunRequest) => `${ORIGIN}${req.originalUrl}`;

const app = new BunRouter();
app.post("/orders", async (req, res) => {
  const signature = verifyRequestSignature(
    {
      method: req.method,
      url: urlOf(req),
      headers: req.headersObj,
      body: req.buffer ?? null,
    },
    { alg: "ed25519", keys: () => partnerKey, tag: "partner" },
  );
  if (!signature.ok)
    return res
      .status(401)
      .json({ code: signature.code, detail: signature.detail });
  const authorization = req.get("authorization") ?? "";
  const proof = verifyDpopProof(req.get("dpop") ?? "", {
    method: req.method,
    url: urlOf(req),
    accessToken: authorization.replace(/^DPoP /, ""),
  });
  if (!proof.ok) return res.status(401).json({ code: proof.code });
  const fresh =
    (await replay.claim(
      `sig:${signature.keyId}:${signature.nonce}`,
      signature.nonceTtlMs,
    )) && (await replay.claim(`dpop:${proof.jkt}:${proof.jti}`, 600_000));
  if (!fresh) return res.status(401).json({ code: "replayed" });
  seen.push({ nonce: signature.nonce, jti: proof.jti, authorization });
  const order = (req.body as { id: string }).id;
  const attempt = (attempts.get(order) ?? 0) + 1;
  attempts.set(order, attempt);
  if (attempt === 1) return res.status(503).json({ code: "try-again" });
  return res.json({ accepted: order, attempt });
});
app.post("/uploads", (req, res) => {
  const field = req.get("content-digest");
  res.json({
    digest: field ?? null,
    matches:
      field === undefined
        ? false
        : verifyContentDigest(field, req.buffer ?? new Uint8Array()),
  });
});

interface Routes {
  "POST /orders": {
    body: { id: string };
    responses: {
      200: { accepted: string; attempt: number };
      401: { code: string; detail?: string };
      503: { code: string };
    };
  };
  "POST /uploads": {
    body: { name: string };
    responses: { 200: { digest: string | null; matches: boolean } };
  };
}

/** A client with `middleware`, retrying a 503 once, served by `app`. */
const clientWith = (middleware: ClientMiddleware[]) =>
  createClient<Routes>({
    baseUrl: ORIGIN,
    auth: { token: () => ACCESS_TOKEN },
    retry: { attempts: 1, methods: ["POST"], on: [503], baseMs: 1, jitter: 0 },
    middleware,
    fetch: (request) => app.fetch(request),
  });

/* ------------------------------------------------------------------ */
step("dpop() then signRequests(), last: a retry signed and proved afresh");
const api = clientWith([
  dpop({ key: dpopKeys }),
  signRequests({
    alg: "ed25519",
    key: signing.privateKey,
    keyId: "partner-1",
    tag: "partner",
    components: ["authorization", "dpop"],
  }),
]);
const answer = await api.post("/orders", { body: { id: "order-1" } });
show("the answer", answer.ok ? answer.data : answer.status);
checkEqual(
  "accepted on the second attempt",
  answer.ok ? answer.data : undefined,
  { accepted: "order-1", attempt: 2 },
);
show("what the server saw, attempt by attempt", seen);
checkEqual("both attempts passed every check", seen.length, 2);
check(
  "each attempt had its own nonce and its own proof",
  seen[0]?.nonce !== seen[1]?.nonce && seen[0]?.jti !== seen[1]?.jti,
  seen,
);
checkEqual(
  "the bearer token went out as a DPoP token",
  seen.map((attempt) => attempt.authorization),
  [`DPoP ${ACCESS_TOKEN}`, `DPoP ${ACCESS_TOKEN}`],
);

/* ------------------------------------------------------------------ */
step("a middleware after signRequests() breaks the signature");
/** Adds a query parameter: the URL the signature covered changes. */
const tracking: ClientMiddleware = (ctx, next) => {
  const url = new URL(ctx.request.url);
  url.searchParams.set("trace", "on");
  ctx.request = new Request(url.href, ctx.request);
  return next();
};
const broken = clientWith([
  dpop({ key: dpopKeys }),
  signRequests({
    alg: "ed25519",
    key: signing.privateKey,
    keyId: "partner-1",
    tag: "partner",
  }),
  tracking,
]);
const refused = await broken.post("/orders", { body: { id: "order-2" } });
checkEqual(
  "refused: what was signed is not what was sent",
  refused.ok ? undefined : [refused.status, refused.error.code],
  [401, "signature-invalid"],
);

/* ------------------------------------------------------------------ */
step("withContentDigest(): a digest without a signature");
const uploads = createClient<Routes>({
  baseUrl: ORIGIN,
  middleware: [withContentDigest({ algorithm: "sha-512" })],
  fetch: (request) => app.fetch(request),
});
const upload = await uploads.post("/uploads", { body: { name: "report.pdf" } });
const digest = upload.ok ? upload.data : undefined;
show("the server read", digest);
check(
  "a sha-512 digest was sent",
  digest?.digest?.startsWith("sha-512=:") === true,
  digest,
);
checkEqual("and it matches the body", digest?.matches, true);

summary();
