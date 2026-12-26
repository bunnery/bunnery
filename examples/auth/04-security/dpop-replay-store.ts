/**
 * `dpopReplayStore(store)`: better-auth's own DPoP check (`verifyDpopProof`
 * from `better-auth/oauth2`) keeping used proofs in a @bunnery/signatures
 * replay store, the one your own signature and DPoP checks use. Each step
 * is asserted.
 *
 * ```bash
 * bun 04-security/dpop-replay-store.ts
 * ```
 *
 * - **A proof is good for one request**: the first `verifyDpopProof` takes
 *   it, a copy is refused with better-auth's `invalid_dpop_proof`.
 * - **One store for every check**: better-auth's ids all start with
 *   `dpop:better-auth:`, so they never meet the ids your own checks claim
 *   in the same store (here @bunnery/signatures' `verifyDpopProof`).
 * - **Any store with `claim(id, ttlMs)`**: `memoryReplayStore()` for one
 *   process, `replayStore(cache)` across processes. Anything else is a
 *   `TypeError`.
 * - **A store that fails** makes better-auth's check reject with the store's
 *   error: the proof is refused, never let through unchecked. Answer it as a
 *   server error the client may retry.
 */
import { dpopReplayStore } from "@bunnery/auth";
import { createDpopProof } from "@bunnery/signatures";
import {
  memoryReplayStore,
  verifyDpopProof as verifyOwnProof,
} from "@bunnery/signatures/server";
import { verifyDpopProof } from "better-auth/oauth2";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("dpopReplayStore: better-auth's DPoP proofs in a shared replay store");

/** The client's key pair: what its proofs are signed with. */
const key = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  false,
  ["sign", "verify"],
);
const url = "https://api.example.com/orders";

/** One replay store, with each id claimed in it recorded. */
const shared = memoryReplayStore();
const claimed: string[] = [];
const store = {
  claim: (id: string, ttlMs: number) => {
    claimed.push(id);
    return shared.claim(id, ttlMs);
  },
};

/* ------------------------------------------------------------------ */
step("A proof is good for one request");

const proof = await createDpopProof({ key, method: "GET", url });
const verified = await verifyDpopProof({
  proofJwt: proof,
  method: "GET",
  url,
  replayStore: dpopReplayStore(store),
});
show("the proof's key thumbprint (jkt)", verified.jkt);
check("better-auth took it", typeof verified.jkt === "string", verified);
const copy = await checkRejects(
  "the same proof again: refused, as better-auth's invalid_dpop_proof",
  () =>
    verifyDpopProof({
      proofJwt: proof,
      method: "GET",
      url,
      replayStore: dpopReplayStore(store),
    }),
  { code: "invalid_dpop_proof" },
);
show("the refusal", copy?.message);

/* ------------------------------------------------------------------ */
step("Your own checks in the same store, under ids of their own");

// Your own check verifies the proof, then claims its jti under a kind of
// its own, for as long as the proof could be presented.
const own = await createDpopProof({ key, method: "POST", url });
const ownResult = verifyOwnProof(own, { method: "POST", url });
check("your own check took its proof", ownResult.ok, ownResult);
if (ownResult.ok)
  checkEqual(
    "and claimed its jti, once",
    await store.claim(`dpop:orders-api:${ownResult.jti}`, 330_000),
    true,
  );
show("the ids claimed", claimed);
checkEqual(
  "better-auth's ids start with dpop:better-auth:",
  claimed.filter((id) => id.startsWith("dpop:better-auth:")).length,
  2,
);
check(
  "your own check claimed an id of another kind",
  claimed.some((id) => !id.startsWith("dpop:better-auth:")),
  claimed,
);

/* ------------------------------------------------------------------ */
step("What it refuses, and a store that fails");

await checkRejects(
  "a store without claim()",
  // @ts-expect-error -- the types refuse it too
  () => dpopReplayStore({ has: () => false }),
  {
    name: "TypeError",
    message: /store must be a replay store with a claim\(id, ttlMs\) function/,
  },
);
const down = {
  claim: () => Promise.reject(new Error("the replay backend is down")),
};
await checkRejects(
  "a failing store: better-auth's check rejects with its error",
  async () =>
    verifyDpopProof({
      proofJwt: await createDpopProof({ key, method: "GET", url }),
      method: "GET",
      url,
      replayStore: dpopReplayStore(down),
    }),
  { message: /the replay backend is down/ },
);

summary();
