/**
 * DPoP proofs: a token bound to a key, so a stolen token is useless alone.
 *
 * ```bash
 * bun 03-tokens/dpop.ts
 * ```
 *
 * - At the token endpoint the client sends a proof without `accessToken`;
 *   the server binds the token to the proof's key by its thumbprint,
 *   `jwkThumbprint()` (the token's `cnf.jkt`), which `verifyDpopProof()`
 *   answers as `jkt`.
 * - At the API, each request carries a fresh proof for its method and URL,
 *   bound to the token (`ath`). The server checks it with `jkt`, so a proof
 *   made with another key is `dpop-key-mismatch`; everything else wrong is
 *   `dpop-proof-invalid`, with a `reason`.
 * - Ed25519 (`EdDSA`) and P-256 (`ES256`) key pairs both work, and their
 *   private halves may be non-extractable.
 * - A proof is good once: the server claims its `jti` in a replay store.
 */
import { createDpopProof, jwkThumbprint } from "@bunnery/signatures";
import { memoryReplayStore, verifyDpopProof } from "@bunnery/signatures/server";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("DPoP proofs");

const TOKEN_URL = "https://auth.example.com/oauth/token";
const ORDERS_URL = "https://api.example.com/orders";
const ACCESS_TOKEN = "demo-access-token-not-a-real-secret";

const ed = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const p256 = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  false,
  ["sign", "verify"],
);

/** The thumbprint of a key pair's public half. */
const thumbprintOf = async (pair: CryptoKeyPair) =>
  jwkThumbprint(await crypto.subtle.exportKey("jwk", pair.publicKey));

/* ------------------------------------------------------------------ */
step("at the token endpoint: a proof without a token");
const tokenProof = await createDpopProof({
  key: ed,
  method: "POST",
  url: TOKEN_URL,
});
show("DPoP", `${tokenProof.slice(0, 48)}…`);
const atToken = verifyDpopProof(tokenProof, { method: "POST", url: TOKEN_URL });
show("the server's answer", atToken);
checkEqual("accepted", atToken.ok, true);
const jkt = await thumbprintOf(ed);
checkEqual(
  "its jkt is the key's thumbprint, for the token's cnf.jkt",
  atToken.jkt,
  jkt,
);

/* ------------------------------------------------------------------ */
step("at the API: a proof bound to the token and its key");
const replay = memoryReplayStore();

/** The API's check: the proof, then its jti claimed once. */
async function api(proof: string, method = "GET", url = ORDERS_URL) {
  const result = verifyDpopProof(proof, {
    method,
    url,
    accessToken: ACCESS_TOKEN,
    jkt,
  });
  if (!result.ok) return result.code;
  const first = await replay.claim(`dpop:${result.jkt}:${result.jti}`, 600_000);
  return first ? "ok" : "replayed";
}

const proof = await createDpopProof({
  key: ed,
  method: "GET",
  url: ORDERS_URL,
  accessToken: ACCESS_TOKEN,
});
checkEqual("the right key, method, URL and token: ok", await api(proof), "ok");
checkEqual(
  "the same proof again: its jti was claimed",
  await api(proof),
  "replayed",
);
const withQuery = await createDpopProof({
  key: ed,
  method: "GET",
  url: `${ORDERS_URL}?page=2`,
  accessToken: ACCESS_TOKEN,
});
checkEqual(
  "the query is left out of htu: ok",
  await api(withQuery, "GET", `${ORDERS_URL}?page=2`),
  "ok",
);

/* ------------------------------------------------------------------ */
step("what is refused");
const stolen = await createDpopProof({
  key: p256,
  method: "GET",
  url: ORDERS_URL,
  accessToken: ACCESS_TOKEN,
});
checkEqual(
  "a thief's own key with the stolen token: key mismatch",
  await api(stolen),
  "dpop-key-mismatch",
);
const otherMethod = await createDpopProof({
  key: ed,
  method: "DELETE",
  url: ORDERS_URL,
  accessToken: ACCESS_TOKEN,
});
checkEqual(
  "a proof made for DELETE, sent with GET",
  await api(otherMethod),
  "dpop-proof-invalid",
);
const otherToken = await createDpopProof({
  key: ed,
  method: "GET",
  url: ORDERS_URL,
  accessToken: "another-token-not-a-real-secret",
});
const athResult = verifyDpopProof(otherToken, {
  method: "GET",
  url: ORDERS_URL,
  accessToken: ACCESS_TOKEN,
  jkt,
});
show("bound to another token", athResult);
checkEqual("bound to another token", athResult.code, "dpop-proof-invalid");
const old = await createDpopProof({
  key: ed,
  method: "GET",
  url: ORDERS_URL,
  accessToken: ACCESS_TOKEN,
  now: Date.now() - 10 * 60_000,
});
checkEqual(
  "made ten minutes ago, past maxAge",
  await api(old),
  "dpop-proof-invalid",
);
checkEqual(
  "the same, with maxAge 900: accepted",
  verifyDpopProof(old, {
    method: "GET",
    url: ORDERS_URL,
    accessToken: ACCESS_TOKEN,
    jkt,
    maxAge: 900,
  }).ok,
  true,
);

/* ------------------------------------------------------------------ */
step("a P-256 key pair: ES256");
const es = await createDpopProof({ key: p256, method: "POST", url: TOKEN_URL });
const esResult = verifyDpopProof(es, { method: "POST", url: TOKEN_URL });
checkEqual("accepted", esResult.ok, true);
checkEqual(
  "its jkt is the P-256 key's thumbprint",
  esResult.jkt,
  await thumbprintOf(p256),
);
const header = JSON.parse(
  new TextDecoder().decode(
    Uint8Array.fromBase64(es.split(".")[0] ?? "", { alphabet: "base64url" }),
  ),
) as { alg: string; typ: string };
check(
  "its header says ES256 and dpop+jwt",
  header.alg === "ES256" && header.typ === "dpop+jwt",
  header,
);

summary();
