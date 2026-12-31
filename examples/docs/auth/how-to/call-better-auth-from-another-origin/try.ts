import { z } from "zod";

// Calls the API as a browser on the pages' address does.
const API = "http://localhost:3000";
const ada = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};

// The cookie better-auth sets, kept as the browser does.
let cookie = "";

async function call(origin: string, path: string, body?: object) {
  return await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", origin, cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
}
// 1. The browser asks first: may this page send a POST?
const preflight = await fetch(`${API}/api/auth/sign-in/email`, {
  method: "OPTIONS",
  headers: {
    origin: "http://localhost:4000",
    "access-control-request-method": "POST",
    "access-control-request-headers": "content-type",
  },
});
const allow = (name: string) =>
  preflight.headers.get(`access-control-allow-${name}`);
console.log(`Preflight: ${preflight.status}`);
console.log(`  allow-origin: ${allow("origin")}`);
console.log(`  allow-credentials: ${allow("credentials")}`);

// 2. Sign up from the pages, and keep the cookie.
const pages = "http://localhost:4000";
const up = await call(pages, "/api/auth/sign-up/email", ada);
cookie = up.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
console.log(`Sign up from the pages: ${up.status}`);
const me = await call(pages, "/me");
console.log(`/me from the pages: ${me.status} ${await me.text()}`);

// 3. Another site tries to act for Ada with her cookie.
const other = "https://other.example";
const forged = await call(other, "/api/auth/sign-out", {});
const Refused = z.object({ code: z.string() });
const { code } = Refused.parse(await forged.json());
console.log(`Sign out from ${other}: ${forged.status} ${code}`);
