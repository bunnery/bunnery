import type { BunRequest } from "@bunnery/common";
import {
  issueClientSecret,
  partnerVerification,
} from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";

// The address partners call and sign, whatever your proxy forwards.
export const ORIGIN = "https://api.example.test";
// The access token your token endpoint gave the client.
export const TOKEN = "demo-token-not-a-real-secret";

// The partner makes this key pair and keeps the private half. You store
// only the public half, as a JWK. Both are made here so the demo runs alone.
export const SIGNING = (await crypto.subtle.generateKey(
  { name: "Ed25519" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const { x } = await crypto.subtle.exportKey("jwk", SIGNING.publicKey);

export const PARTNERS = partnerVerification({
  // Look the client up in your own database; one client here.
  clients: (id) =>
    id === "orders-client"
      ? {
          id,
          active: true,
          revision: 1,
          clientAuth: {
            method: "client_secret",
            secrets: [issueClientSecret().credential],
          },
          requestSigning: {
            alg: "ed25519",
            keys: [
              {
                keyId: "k1",
                jwk: { kty: "OKP", crv: "Ed25519", x: x as string },
              },
            ],
          },
          tokenBinding: { mode: "none" },
          ipAllowlist: [],
        }
      : undefined,
  // Your own token check: which client the bearer token belongs to.
  token: (req: BunRequest) =>
    req.getHeader("authorization") === `Bearer ${TOKEN}`
      ? { clientId: "orders-client" }
      : undefined,
  publicOrigin: ORIGIN,
  replay: memoryReplayStore(),
  floor: "always",
});
