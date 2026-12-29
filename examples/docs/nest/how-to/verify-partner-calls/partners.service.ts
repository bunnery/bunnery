import type { BunRequest } from "@bunnery/nest";
import type { PartnerToken } from "@bunnery/security/partners";
import { partnerVerification } from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { StoredPartner } from "./partners.interface";

/** The address partners call, in front of the app: a proxy ends TLS there. */
export const PUBLIC_ORIGIN = "https://api.example.com";

const stored = StoredPartner.parse(await Bun.file("partner.json").json());

/** The tokens the token endpoint issued, by value. Use a store in production. */
export const TOKENS = new Map<string, PartnerToken>();

/** How partners and their calls are checked. */
export const PARTNERS = partnerVerification({
  // The registered partners, looked up by id: from a database in a real app.
  clients: (id) =>
    id === "acme"
      ? {
          id,
          active: true,
          revision: 1,
          clientAuth: { method: "client_secret", secrets: [stored.credential] },
          requestSigning: {
            alg: "ed25519",
            keys: [
              {
                keyId: "acme-key-1",
                jwk: { kty: "OKP", crv: "Ed25519", x: stored.x },
              },
            ],
          },
          tokenBinding: { mode: "none" },
          ipAllowlist: [],
        }
      : undefined,
  // The token a call carries, as the token endpoint recorded it.
  token: (req: BunRequest) => {
    const header = req.getHeader("authorization") ?? "";
    return header.startsWith("Bearer ")
      ? TOKENS.get(header.slice(7))
      : undefined;
  },
  publicOrigin: PUBLIC_ORIGIN,
  tokenEndpoint: `${PUBLIC_ORIGIN}/oauth/token`,
  // Each signature is accepted once.
  replay: memoryReplayStore(),
  // Refuse a partner that would call with a bearer token alone.
  floor: "always",
});
