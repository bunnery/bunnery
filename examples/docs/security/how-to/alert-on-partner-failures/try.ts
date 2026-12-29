import { alertRulePreset } from "@bunnery/security/control";
import { z } from "zod";

const api = "http://127.0.0.1:4000/security-api";
const headers = {
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

// 1. The two partner alert rules, as the presets give them.
const presets = ["partnerFailures", "partnerNewAddress"] as const;
for (const name of presets) {
  const options = { id: name, scope: "global", channels: [] };
  const { id, ...rule } = alertRulePreset(name, options);
  const body = JSON.stringify({ ...rule, revision: null });
  const init = { method: "PUT", headers, body };
  const saved = await fetch(`${api}/alerts/rules/${id}`, init);
  console.log(`Rule ${name}: ${saved.status}`);
}

// 2. The partner's token requests, from three addresses.
const secret = await Bun.file("partner-secret.txt").text();
async function token(address: string, clientSecret: string) {
  const form = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "example-orders",
    client_secret: clientSecret,
  });
  const url = "http://localhost:3000/oauth/token";
  const answer = await fetch(url, {
    method: "POST",
    body: form,
    // As the proxy in front of the gateway reports it.
    headers: { "X-Forwarded-For": address },
  });
  await answer.body?.cancel();
  return answer.status;
}
const first = await token("203.0.113.9", secret);
console.log(`From its usual address: ${first}`);
const wrong = [];
for (let i = 1; i <= 5; i++) {
  wrong.push(await token("198.51.100.7", `guess-${i}`));
}
console.log(`Five wrong secrets: ${wrong.join(" ")}`);
const moved = await token("198.51.100.8", secret);
console.log(`From an address it never used: ${moved}`);

// 3. The open alerts, once the counts reached the store
// and the rules were checked.
const Open = z.object({
  items: z.array(z.object({ rule: z.string() })),
});
async function openAlerts() {
  const res = await fetch(`${api}/alerts/open`, { headers });
  return Open.parse(await res.json()).items;
}
// Each takes a second or two: ask again, for up to 20 s.
let items = await openAlerts();
for (let i = 0; i < 40 && items.length < 2; i++) {
  await Bun.sleep(500);
  items = await openAlerts();
}
for (const alert of items) console.log(`Open alert: ${alert.rule}`);
