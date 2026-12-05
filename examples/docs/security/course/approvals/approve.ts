const base = "http://127.0.0.1:4000";

// Signs `token` in and steps up with `code`: their cookies.
async function signIn(token: string, code: string) {
  const operator = `operator=${token}`;
  const stepUp = await fetch(`${base}/step-up`, {
    method: "POST",
    headers: { Cookie: operator },
    body: JSON.stringify({ code }),
  });
  const [stepped] = stepUp.headers.getSetCookie()[0].split(";");
  return `${operator}; ${stepped}`;
}

const cookies: Record<string, string> = {
  Ada: await signIn("ada-token", "111111"),
  Bob: await signIn("bob-token", "222222"),
};

// Calls the control plane as `who`, with their cookies.
async function call(who: string, path: string, body?: object) {
  const response = await fetch(`${base}/security-api${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Cookie: cookies[who],
      "Content-Type": "application/json",
      "X-Bun-Security-Csrf": "1",
    },
    body: JSON.stringify(body),
  });
  const label = body ? `${who} approves` : `${who} reads`;
  console.log(`${label}: ${response.status}`);
  return response.json();
}

// The change waiting for a second person.
interface Approval {
  id: string;
  action: string;
  scope: string;
  author: string;
  revision: number;
}
const waiting = (await call("Bob", "/approvals")) as {
  items: Approval[];
};
const [{ id, action, scope, author, revision }] = waiting.items;
console.log(`Waiting: ${action} of ${scope}, by ${author}`);

// Ada may not approve her own change. Bob may.
const path = `/approvals/${id}/approve`;
const decision = { revision, reason: "Checked the office" };
await call("Ada", path, decision);
const approved = (await call("Bob", path, decision)) as {
  result: { version: { number: number } };
};
const { number } = approved.result.version;
console.log(`Published version ${number}`);
