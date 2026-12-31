// The partner's side: get a token, then sign each call with its key.
import { signRequest } from "@bunnery/signatures";
import { z } from "zod";

const PUBLIC = "https://api.example.com"; // the address the partner signs
const APP = "http://localhost:3000"; // where this demo actually sends it

const Kept = z.object({
  jwk: z.object({
    kty: z.string(),
    crv: z.string(),
    x: z.string(),
    d: z.string(),
  }),
  secret: z.string(),
});
const kept = Kept.parse(await Bun.file("partner-key.json").json());
const key = await crypto.subtle.importKey(
  "jwk",
  kept.jwk,
  { name: "Ed25519" },
  false,
  ["sign"],
);

const Issued = z.object({ access_token: z.string(), token_type: z.string() });
const issued = await fetch(`${APP}/oauth/token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "acme",
    client_secret: kept.secret,
  }),
});
const { access_token } = Issued.parse(await issued.json());
console.log("token:", issued.status);

/** Sends a call built for the public address to the app, as the proxy would. */
async function send(request: Request) {
  const answer = await fetch(APP + new URL(request.url).pathname, {
    method: request.method,
    headers: request.headers,
  });
  console.log(answer.status, await answer.text());
}

const call = new Request(`${PUBLIC}/partner/orders`, {
  headers: { authorization: `Bearer ${access_token}` },
});
const signed = await signRequest(call, {
  alg: "ed25519",
  key,
  keyId: "acme-key-1",
});
await send(signed);
// The same signed call again: a replay.
await send(signed);
// No signature at all.
await send(call);
