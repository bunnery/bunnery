import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import {
  memoryReplayStore,
  verifyRequestSignature,
} from "@bunnery/signatures/server";
import { keys, signedOrder } from "./partner";

// Your side: the partner's public key, under the id they sign with.
const partnerKey = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
  format: "jwk",
});
const replay = memoryReplayStore();

/** What `receive` reads of a request: any `Request` has it. */
interface Incoming {
  readonly method: string;
  readonly url: string;
  readonly headers: { get: (name: string) => string | null };
  arrayBuffer: () => Promise<ArrayBuffer>;
}

// What your route does with each request.
async function receive(request: Incoming, url = request.url): Promise<string> {
  const body = new Uint8Array(await request.arrayBuffer());
  const result = verifyRequestSignature(
    { method: request.method, url, headers: request.headers, body },
    {
      alg: "ed25519",
      keys: (keyId) => (keyId === "partner-key-1" ? partnerKey : undefined),
    },
  );
  if (!result.ok) return `Refused: ${result.code}`;
  if (
    !(await replay.claim(
      `sig:${result.keyId}:${result.nonce}`,
      result.nonceTtlMs,
    ))
  )
    return "Refused: signature-replay";
  return `Accepted: signed with ${result.keyId}`;
}

const order = await signedOrder('{"item":"bread","quantity":2}');
console.log(await receive(order.clone()));
// The same request again, as an attacker who copied it would send it.
console.log(await receive(order.clone()));

// A body changed on the way.
const changed = await signedOrder('{"item":"bread","quantity":2}');
console.log(
  await receive(
    new Request(changed, { body: '{"item":"bread","quantity":200}' }),
  ),
);

// Checked against another URL than the one signed, as behind a proxy.
const proxied = await signedOrder('{"item":"bread","quantity":2}');
console.log(await receive(proxied, "http://10.0.0.5:3000/orders"));
