import { alertRulePreset } from "@bunnery/security/control";
import { z } from "zod";

// Calls the control plane as its admin.
async function call(method: string, path: string, body: object) {
  const api = "http://127.0.0.1:4000/security-api";
  const response = await fetch(api + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Bun-Security-Csrf": "1",
    },
    body: JSON.stringify(body),
  });
  console.log(`${method} ${path}: ${response.status}`);
  return response;
}

// 1. A webhook channel. Its secret is shown this once.
const created = await call("POST", "/alerts/channels", {
  id: "ops",
  name: "Ops webhook",
  type: "webhook",
  url: "http://127.0.0.1:3000/hook",
});
const Channel = z.object({ secret: z.string() });
const channel = Channel.parse(await created.json());
await Bun.write("alert-secret.txt", channel.secret);

// 2. A rule: any one rule refusing 5 times in an hour.
const { id, ...rule } = alertRulePreset("ruleTripped", {
  id: "tripped",
  scope: "global",
  channels: ["ops"],
});
await call("PUT", `/alerts/rules/${id}`, {
  ...rule,
  revision: null,
});
