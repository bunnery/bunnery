import { dpopReplayStore } from "@bunnery/auth";
import { createDpopProof } from "@bunnery/signatures";
import {
  memoryReplayStore,
  verifyDpopProof as verifyOwnProof,
} from "@bunnery/signatures/server";
import { verifyDpopProof } from "better-auth/oauth2";

// One replay store for every proof check in the app.
const store = memoryReplayStore();
const replayStore = dpopReplayStore(store);

// The client's key, which signs its proofs.
const key = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  false,
  ["sign", "verify"],
);
const url = "https://api.example.com/orders";

// 1. better-auth checks a proof, and claims it.
const proof = await createDpopProof({ key, method: "GET", url });
const check = { proofJwt: proof, method: "GET", url, replayStore };
const taken = await verifyDpopProof(check);
console.log(`better-auth took it: ${taken.jkt.length > 0}`);

// 2. The same proof again is refused.
try {
  await verifyDpopProof(check);
} catch (error) {
  const code =
    error instanceof Error && "code" in error
      ? String(error.code)
      : String(error);
  console.log(`The same proof again: ${code}`);
}

// 3. Your own check claims its proofs in the same store,
// under a name of its own.
const own = await createDpopProof({ key, method: "POST", url });
const result = verifyOwnProof(own, { method: "POST", url });
if (result.ok) {
  const id = `dpop:orders-api:${result.jti}`;
  // Five minutes, and 30 s for clocks that differ.
  const life = 330_000;
  console.log(`Ours, first: ${await store.claim(id, life)}`);
  console.log(`Ours, again: ${await store.claim(id, life)}`);
}
