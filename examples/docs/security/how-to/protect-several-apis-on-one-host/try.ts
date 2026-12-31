import { shopToken, startApi } from "./service";

const ok = () => new Response("ok");
const accounts = await startApi("accounts", ok);

// Shop asks accounts about the visitor it is serving.
const withToken = (visitor: string) => ({
  "X-Forwarded-For": "192.0.2.10",
  "X-Service-Token": shopToken,
  "X-Service-Client-Ip": visitor,
});
// Shop's /me asks accounts; its other pages answer alone.
const shop = await startApi("shop", async (request) => {
  const address = new URL(request.url);
  if (address.pathname !== "/me") return ok();
  const visitor = request.headers.get("x-forwarded-for") ?? "";
  const signed = address.searchParams.has("token");
  const headers = signed
    ? withToken(visitor)
    : { "X-Forwarded-For": "192.0.2.10" };
  const url = new URL("/internal/me", accounts.url);
  const answer = await fetch(url, { headers });
  await answer.body?.cancel();
  return new Response(null, { status: answer.status });
});
const partner = await startApi("partner", ok);
const apis = { accounts, shop, partner };

type Api = typeof accounts;

// A visit from `ip`, as the proxy in front reports it.
async function visit(api: Api, ip: string, path = "/") {
  const headers = { "X-Forwarded-For": ip };
  const response = await fetch(new URL(path, api.url), { headers });
  await response.body?.cancel();
  return response.status;
}

// 1. Accounts bans an address: the other two refuse it too.
accounts.security.ban({ ip: "203.0.113.9", duration: "1h" });
await accounts.security.flush();
for (const [name, api] of Object.entries(apis)) {
  let status = 0;
  for (let i = 0; i < 25 && status !== 403; i++) {
    status = await visit(api, "203.0.113.9");
    if (status !== 403) await Bun.sleep(200);
  }
  console.log(`${name} to 203.0.113.9: ${status}`);
}

// 2. Shop calls accounts for six visitors, with its token.
const visitors = ["1", "2", "3", "4", "5", "6"];
const signed = [];
for (const n of visitors) {
  signed.push(await visit(shop, `198.51.100.${n}`, "/me?token"));
}
console.log(`With the token: ${signed.join(" ")}`);

// 3. The same calls without the token count for shop.
const plain = [];
for (const n of visitors) {
  plain.push(await visit(shop, `198.51.100.${n}`, "/me"));
}
console.log(`Without it: ${plain.join(" ")}`);

for (const api of Object.values(apis)) await api.stop();
