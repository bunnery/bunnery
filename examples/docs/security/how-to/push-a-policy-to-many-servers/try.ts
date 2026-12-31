import { z } from "zod";
import { startServer } from "./service";

const api = "http://127.0.0.1:4000/security-api";
const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};
const Agent = z.object({ secret: z.string() });
const Version = z.object({ id: z.string(), number: z.number() });
const Bundle = z.object({
  service: z.string(),
  version: z.number(),
});
const Published = z.object({
  version: Version,
  bundles: z.array(Bundle),
});

function call(method: string, path: string, body: object) {
  const init = { method, headers, body: JSON.stringify(body) };
  return fetch(api + path, init);
}

// Makes an agent for the shop service: its secret, once.
async function register(id: string) {
  const agent = { id, service: "shop" };
  const response = await call("POST", "/agents", agent);
  return Agent.parse(await response.json()).secret;
}

// Publishes a block list for every service, and answers
// the version of the shop's signed policy it made.
let head: string | null = null;
async function publish(ips: string[]) {
  const lists = ips.map((ip) => ({ ip, action: "block" }));
  const draft = { policy: { lists }, revision: null };
  await call("PUT", "/policies/global/draft", draft);
  const confirm = "global";
  const response = await call("POST", "/policies/global/publish", {
    expectedHead: head,
    confirm,
  });
  const answer = Published.parse(await response.json());
  head = answer.version.id;
  console.log(`Published version ${answer.version.number}`);
  const shop = answer.bundles.find((b) => b.service === "shop");
  return shop?.version ?? 0;
}

type Server = Awaited<ReturnType<typeof startServer>>;

// A visit from `ip`, as the proxy in front reports it.
async function visit(name: string, server: Server, ip: string) {
  const forwarded = { "X-Forwarded-For": ip };
  const response = await fetch(server.url, { headers: forwarded });
  await response.body?.cancel();
  console.log(`  ${name} to ${ip}: ${response.status}`);
}

// Waits up to five seconds for each server to take `version`.
async function took(version: number, servers: Server[]) {
  for (let i = 0; i < 50; i++) {
    const all = servers.every((s) => (s.version() ?? 0) >= version);
    if (all) return true;
    await Bun.sleep(100);
  }
  return false;
}

// 1. The shop service, and an agent for each of its servers.
await call("POST", "/services", { id: "shop", name: "Shop" });
const secret1 = await register("shop-1");
const secret2 = await register("shop-2");

// 2. Publish, then start both servers.
await publish(["203.0.113.7"]);
const one = await startServer("shop-1", secret1);
const two = await startServer("shop-2", secret2);
await visit("shop-1", one, "203.0.113.7");
await visit("shop-2", two, "198.51.100.9");

// 3. Publish again: both take it without a restart.
const range = ["203.0.113.7", "198.51.100.0/24"];
const second = await publish(range);
console.log("Both took it:", await took(second, [one, two]));
await visit("shop-1", one, "198.51.100.9");
await visit("shop-2", two, "198.51.100.9");

// 4. Restart shop-1 with the control plane out of reach.
await one.stop();
const away = "http://127.0.0.1:9/security-api";
const again = await startServer("shop-1", secret1, away);
const kept = again.version() === second;
console.log("Restarted on the last policy:", kept);
await visit("shop-1", again, "198.51.100.9");

await again.stop();
await two.stop();
