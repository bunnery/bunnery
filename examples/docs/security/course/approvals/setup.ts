import { policy } from "./security";

const base = "http://127.0.0.1:4000";
let cookies = "operator=ada-token";

// Calls the control plane as Ada.
async function call(method: string, path: string, body: object) {
  const response = await fetch(`${base}/security-api${path}`, {
    method,
    headers: {
      Cookie: cookies,
      "Content-Type": "application/json",
      "X-Bun-Security-Csrf": "1",
    },
    body: JSON.stringify(body),
  });
  console.log(`${method} ${path}: ${response.status}`);
  return response.json();
}

// 1. Name the service, and write its rules in a draft.
const service = { id: "my-app", name: "my-app" };
await call("POST", "/services", service);
const scope = "/policies/service:my-app";
await call("PUT", `${scope}/draft`, { policy, revision: null });

// 2. Publish. Without a fresh code, the answer is 401.
const publish = {
  expectedHead: null,
  message: "The rules from security.ts",
};
await call("POST", `${scope}/publish`, publish);

// 3. Ada types her code, and keeps the cookie it earns.
const stepUp = await fetch(`${base}/step-up`, {
  method: "POST",
  headers: { Cookie: cookies },
  body: JSON.stringify({ code: "111111" }),
});
console.log(`Step-up: ${stepUp.status}`);
const [stepped] = stepUp.headers.getSetCookie()[0].split(";");
cookies = `${cookies}; ${stepped}`;

// 4. Publish again: now it waits for a second person.
interface Approval {
  status: string;
  dangerous: string[];
}
const answer = await call("POST", `${scope}/publish`, publish);
const approval = answer as Approval;
const why = approval.dangerous.join(", ");
console.log(`Approval ${approval.status}: ${why}`);

// 5. Make the agent that carries the rules to my-app.
const agent = (await call("POST", "/agents", {
  id: "my-app-1",
  service: "my-app",
})) as { secret: string };
await Bun.write("agent-secret.txt", agent.secret);
