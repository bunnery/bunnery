import { signRequest } from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import { KeyObject } from "node:crypto";

/** One of the caller's keys: its id and its key pair. */
interface CallerKey {
  keyId: string;
  pair: CryptoKeyPair;
}

const { subtle } = crypto;
const algorithm = { name: "Ed25519" };
async function newKey(keyId: string): Promise<CallerKey> {
  const pair = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
  // Ed25519 makes a pair: this check tells TypeScript so.
  if (!("privateKey" in pair)) throw new TypeError("no pair");
  return { keyId, pair };
}

// Your side: the caller's live public keys, by key id.
const registered = new Map<string, KeyObject>();
const keys = (keyId: string) => registered.get(keyId);
const options = { alg: "ed25519", keys } as const;

function register({ keyId, pair }: CallerKey) {
  registered.set(keyId, KeyObject.from(pair.publicKey));
}

// The caller signs a request; your server checks it.
async function call(label: string, caller: CallerKey) {
  const { keyId, pair } = caller;
  const url = "https://api.example.com/orders";
  const signed = await signRequest(new Request(url), {
    alg: "ed25519",
    key: pair.privateKey,
    keyId,
  });
  const parts = {
    method: signed.method,
    url: signed.url,
    headers: signed.headers,
    body: null,
  };
  const result = verifyRequestSignature(parts, options);
  const kept = result.ok && `accepted, ${result.keyId}`;
  console.log(label, kept || result.code);
}

const old = await newKey("orders-2026");
register(old);
await call("Old key:", old);

// 1. Register the new key beside the old one.
const next = await newKey("orders-2027");
register(next);
await call("Both live, old key:", old);
await call("Both live, new key:", next);

// 2. When only the new key is in use, revoke the old one.
registered.delete(old.keyId);
await call("Revoked, old key:", old);
await call("Revoked, new key:", next);
