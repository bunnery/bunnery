import { policy } from "./security";

// Calls the control plane as Ada.
async function call(method: string, path: string, body: object) {
  const api = "http://127.0.0.1:4000/security-api";
  const response = await fetch(api + path, {
    method,
    headers: {
      Cookie: "operator=ada-token",
      "Content-Type": "application/json",
      "X-Bun-Security-Csrf": "1",
    },
    body: JSON.stringify(body),
  });
  console.log(`${method} ${path}: ${response.status}`);
  return response.json();
}

// 1. Name the service.
const service = { id: "my-app", name: "my-app" };
await call("POST", "/services", service);

// 2. Give it the rules from security.ts, and publish them.
const scope = "/policies/service:my-app";
await call("PUT", `${scope}/draft`, { policy, revision: null });
await call("POST", `${scope}/publish`, {
  expectedHead: null,
  message: "The rules from security.ts",
  // An allow entry is a dangerous change: confirm it.
  confirm: "service:my-app",
});

// 3. Make the agent that carries them to my-app.
const agent = (await call("POST", "/agents", {
  id: "my-app-1",
  service: "my-app",
})) as { secret: string };
await Bun.write("agent-secret.txt", agent.secret);
