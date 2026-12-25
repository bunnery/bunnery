/**
 * The example's partner verification and what it reads: one client,
 * `acme-orders`, which authenticates with a secret and signs its calls
 * with Ed25519, and the tokens the token endpoint mints, kept in memory.
 */
import type { BunRequest } from "@bunnery/common";
import type { PartnerToken } from "@bunnery/security/partners";
import {
  issueClientSecret,
  partnerVerification,
} from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";

/** What partners address and sign. */
export const ORIGIN = "https://api.example.test";

/** The secret the server issued to acme-orders, shown to the partner once. */
export const ISSUED = issueClientSecret();

/** acme-orders' signing key pair; the partner holds the private half. */
export const SIGNING = (await crypto.subtle.generateKey(
  { name: "Ed25519" },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const { x } = await crypto.subtle.exportKey("jwk", SIGNING.publicKey);

/** The tokens minted, by value. */
export const TOKENS = new Map<string, PartnerToken>();

/** The verification `SecurityModule` is given as `partners`. */
export const PARTNERS = partnerVerification({
  clients: (id) =>
    id === "acme-orders"
      ? {
          id,
          active: true,
          revision: 1,
          clientAuth: { method: "client_secret", secrets: [ISSUED.credential] },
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
  token: (req: BunRequest) => {
    const match = /^Bearer (\S+)$/.exec(req.getHeader("authorization") ?? "");
    return match === null ? undefined : TOKENS.get(match[1]);
  },
  publicOrigin: ORIGIN,
  tokenEndpoint: `${ORIGIN}/oauth/token`,
  replay: memoryReplayStore(),
  floor: "always",
});
