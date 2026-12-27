import { BunHttpAdapter, validate } from "@bunnery/common";
import {
  memoryReplayStore,
  verifyClientAssertion,
} from "@bunnery/signatures/server";
import { createPublicKey } from "node:crypto";
import { z } from "zod";

const PublicJwk = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string(),
});
// The token request: a form of strings.
const Form = z.record(z.string(), z.string());

// The clients you registered, each with its public keys.
const file = Bun.file("orders-app.json");
const jwk = PublicJwk.parse(await file.json());
const key = createPublicKey({ key: jwk, format: "jwk" });
const ordersKeys = [{ keyId: "orders-2027", key }];
const clients = new Map([["orders-app", ordersKeys]]);

const audience = "http://localhost:3000/oauth/token";
// The assertion type RFC 7523 names.
const urn = "urn:ietf:params:oauth:client-assertion-type";
const jwtBearer = `${urn}:jwt-bearer`;
const replay = memoryReplayStore();
const skew = 30;

const app = new BunHttpAdapter();

const checked = validate({ body: Form });
app.post("/oauth/token", checked, async (req, res) => {
  const form = req.body;
  const refuse = (description: string) =>
    res.status(401).json({
      error: "invalid_client",
      error_description: description,
    });

  const clientId = form.client_id ?? "";
  const keys = clients.get(clientId);
  const type = form.client_assertion_type;
  const known = keys !== undefined && type === jwtBearer;
  if (!known) return refuse("unknown client");

  const assertion = form.client_assertion ?? "";
  const options = { clientId, audience, keys, skew };
  const result = verifyClientAssertion(assertion, options);
  if (!result.ok) return refuse(result.reason);

  // Accept each assertion once, until it expires.
  const ttl = (result.exp + skew) * 1000 - Date.now();
  const id = `jti:${clientId}:${result.jti}`;
  if (!(await replay.claim(id, ttl)))
    return refuse("the client assertion was used before");

  res.json({
    access_token: crypto.randomUUID(),
    token_type: "Bearer",
    expires_in: 300,
  });
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
