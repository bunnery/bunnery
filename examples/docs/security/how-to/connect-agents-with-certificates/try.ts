import { z } from "zod";
import { tryAgent } from "./agent";
import { certs } from "./certs-file";

const api = "https://localhost:4000/security-api";
const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};
const tls = { ca: certs.ca };
function call(method: string, path: string, body: object) {
  const init = { method, headers, body: JSON.stringify(body) };
  return fetch(api + path, { ...init, tls });
}

// 1. A service, and a policy for it.
await call("POST", "/services", { id: "shop", name: "Shop" });
const lists = [{ ip: "203.0.113.7", action: "block" }];
await call("PUT", "/policies/global/draft", {
  policy: { lists },
  revision: null,
});
await call("POST", "/policies/global/publish", {
  expectedHead: null,
  confirm: "global",
});

// 2. The agent, bound to its certificate's thumbprint.
const thumbprint = `x5t#S256:${certs.agentThumbprint}`;
const made = await call("POST", "/agents", {
  id: "shop-1",
  service: "shop",
  certificate: [thumbprint],
});
const Agent = z.object({ secret: z.string() });
const { secret } = Agent.parse(await made.json());
console.log(`Agent registered: ${made.status}`);

// 3. Its secret, with and without the certificate.
const own = await tryAgent("own", secret, certs.agent);
console.log(`With its certificate: ${own}`);
const none = await tryAgent("none", secret, {});
console.log(`Without one: ${none}`);
const other = await tryAgent("other", secret, certs.other);
console.log(`With another: ${other}`);
