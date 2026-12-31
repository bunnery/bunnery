import { createClientAssertion } from "@bunnery/signatures";
import { z } from "zod";

const PublicJwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});
const PrivateJwk = PublicJwk.extend({ d: z.string() });

const saved = Bun.env.CLIENT_PRIVATE_KEY ?? "{}";
const jwk = PrivateJwk.parse(JSON.parse(saved));
const uses = ["sign"] as const;
const key = await crypto.subtle.importKey(
  "jwk",
  jwk,
  { name: "Ed25519" },
  false,
  uses,
);

const tokenUrl = "http://localhost:3000/oauth/token";
// The assertion type RFC 7523 names.
const urn = "urn:ietf:params:oauth:client-assertion-type";
const jwtBearer = `${urn}:jwt-bearer`;

// A short JWT, signed with the client's private key.
const assertion = (audience: string) =>
  createClientAssertion({
    key,
    clientId: "orders-app",
    audience,
    keyId: "orders-2027",
  });

/** What the token endpoint answers. */
const Answer = z.object({
  token_type: z.string().optional(),
  error_description: z.string().optional(),
});

async function askForToken(label: string, signed: string) {
  const response = await fetch(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: "orders-app",
      client_assertion_type: jwtBearer,
      client_assertion: signed,
    }),
  });
  const body = Answer.parse(await response.json());
  const said = body.token_type ?? body.error_description;
  console.log(label, response.status, said);
}

const first = await assertion(tokenUrl);
await askForToken("Token:", first);
await askForToken("Same assertion:", first);

// Signed for another server's token endpoint.
const other = "https://auth.example.com/oauth/token";
const elsewhere = await assertion(other);
await askForToken("Other server's:", elsewhere);
