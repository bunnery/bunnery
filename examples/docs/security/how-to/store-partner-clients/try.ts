import { z } from "zod";

// The partner asks for a token with its client secret.
const secret = await Bun.file("partner-secret.txt").text();
const form = new URLSearchParams({
  grant_type: "client_credentials",
  client_id: "example-orders",
  client_secret: secret,
});
const url = "http://localhost:3000/oauth/token";
const answer = await fetch(url, { method: "POST", body: form });
// A refusal is OAuth's own shape: `{ error }`.
const Refusal = z.object({ error: z.string() });
const said = answer.ok ? "a token" : Refusal.parse(await answer.json()).error;
console.log(`Token: ${answer.status} ${said}`);
