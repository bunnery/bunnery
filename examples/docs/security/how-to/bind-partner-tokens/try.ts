import { createDpopProof } from "@bunnery/signatures";
import { z } from "zod";

const origin = "http://localhost:3000";
const tokenUrl = `${origin}/oauth/token`;
const reportsUrl = `${origin}/partner/reports`;

const Token = z.object({
  access_token: z.string(),
  token_type: z.string(),
});
const Problem = z.object({ code: z.string() });
async function show(label: string, response: Response) {
  const text = await response.text();
  const problem = Problem.safeParse(JSON.parse(text));
  const said = problem.success ? problem.data.code : text;
  console.log(`${label}: ${response.status} ${said}`);
}

// --- DPoP: the mobile client's key ---
const p256 = { name: "ECDSA", namedCurve: "P-256" };
const both = ["sign", "verify"] as const;
const key = await crypto.subtle.generateKey(p256, false, both);
const thief = await crypto.subtle.generateKey(p256, false, both);
const proof = (pair: CryptoKeyPair, accessToken: string) =>
  createDpopProof({
    key: pair,
    method: "GET",
    url: reportsUrl,
    accessToken,
  });

const form = new URLSearchParams({
  grant_type: "client_credentials",
  client_id: "example-mobile",
  client_secret: Bun.env.MOBILE_CLIENT_SECRET ?? "",
});
const signIn = await createDpopProof({
  key,
  method: "POST",
  url: tokenUrl,
});
const issued = await fetch(tokenUrl, {
  method: "POST",
  headers: { DPoP: signIn },
  body: form,
});
const mobile = Token.parse(await issued.json());
console.log(`Mobile token: ${mobile.token_type}`);
const dpopToken = mobile.access_token;

const dpop = (pair: CryptoKeyPair, scheme = "DPoP") =>
  proof(pair, dpopToken).then((DPoP) => ({
    Authorization: `${scheme} ${dpopToken}`,
    DPoP,
  }));
const get = (headers: Record<string, string>) => fetch(reportsUrl, { headers });
await show("  with its key", await get(await dpop(key)));
const copied = { Authorization: `Bearer ${dpopToken}` };
await show("  copied, alone", await get(copied));
const other = await dpop(thief);
await show("  copied, another key", await get(other));

// --- Certificate: the reports client ---
// try.ts plays the proxy: it passes the certificate on.
const pem = (file: string) => Bun.file(file).text();
const forwarded = async (file: string) => {
  const cert = encodeURIComponent(await pem(file));
  return { "X-Forwarded-Client-Cert": `Cert="${cert}"` };
};
const reportsForm = new URLSearchParams({
  grant_type: "client_credentials",
  client_id: "example-reports",
});
const certAnswer = await fetch(tokenUrl, {
  method: "POST",
  headers: await forwarded("reports.pem"),
  body: reportsForm,
});
const report = Token.parse(await certAnswer.json());
console.log(`Reports token: ${report.token_type}`);
const bearer = `Bearer ${report.access_token}`;
const call = async (file?: string) => {
  const cert = file === undefined ? {} : await forwarded(file);
  const headers = { Authorization: bearer, ...cert };
  return fetch(reportsUrl, { headers });
};
await show("  with its certificate", await call("reports.pem"));
await show("  copied, alone", await call());
const another = "  copied, another certificate";
await show(another, await call("other.pem"));
