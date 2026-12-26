import { browser } from "./browser";

const password = "correct horse battery staple";
const api = "/security-api";

async function signIn(email: string) {
  const send = browser();
  const signedIn = await send("POST", "/api/auth/sign-in/email", {
    email,
    password,
  });
  return { send, id: signedIn.body.user.id as string };
}

const ada = await signIn("ada@example.com");
const xavier = await signIn("xavier@example.com");

// 1. Xavier proposes a change: a new viewer of the rules.
const proposed = await xavier.send("POST", `${api}/role-bindings`, {
  operator: "contractor-1",
  role: "viewer",
  scope: "global",
});
const approval = proposed.body.id;
console.log(`Xavier proposes: ${proposed.status}`);

// 2. Xavier, an admin, acts as Ada.
await xavier.send("POST", "/api/auth/admin/impersonate-user", {
  userId: ada.id,
});
const me = await xavier.send("GET", `${api}/operators/me`);
console.log(`Acting as ${me.body.name},`);
console.log(`  behind them: ${me.body.realActor.name}`);

// 3. As Ada, he tries to approve his own change.
const decide = `${api}/approvals/${approval}/approve`;
const self = await xavier.send("POST", decide, { revision: 1 });
console.log(`Approve as "Ada": ${self.status} ${self.body.code}`);
await xavier.send("POST", "/api/auth/admin/stop-impersonating");

// 4. Ada herself approves it.
const real = await ada.send("POST", decide, { revision: 1 });
console.log(`Ada approves: ${real.status}`);

// 5. The audit log finds what Xavier did as someone else.
interface AuditItem {
  action: string;
  entry: { phase: string; outcome?: string; reason?: string };
}
const audit = await ada.send("GET", `${api}/audit?realActor=${xavier.id}`);
for (const { action, entry } of audit.body.items as AuditItem[]) {
  const result = entry.outcome
    ? `${entry.outcome}, ${entry.reason}`
    : entry.phase;
  console.log(`Audit, Xavier as Ada: ${action}, ${result}`);
}
