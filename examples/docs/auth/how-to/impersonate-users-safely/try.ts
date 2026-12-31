import { z } from "zod";
import { browser } from "./browser";

const password = "correct horse battery staple";
const api = "/security-api";

async function signIn(email: string) {
  const send = browser();
  const signedIn = await send("POST", "/api/auth/sign-in/email", {
    email,
    password,
  });
  const { user } = signedIn.json(
    z.object({ user: z.object({ id: z.string() }) }),
  );
  return { send, id: user.id };
}

const ada = await signIn("ada@example.com");
const xavier = await signIn("xavier@example.com");

// 1. Xavier proposes a change: a new viewer of the rules.
const proposed = await xavier.send("POST", `${api}/role-bindings`, {
  operator: "contractor-1",
  role: "viewer",
  scope: "global",
});
const approval = proposed.json(z.object({ id: z.string() })).id;
console.log(`Xavier proposes: ${proposed.status}`);

// 2. Xavier, an admin, acts as Ada.
await xavier.send("POST", "/api/auth/admin/impersonate-user", {
  userId: ada.id,
});
const me = await xavier.send("GET", `${api}/operators/me`);
const acting = me.json(
  z.object({
    name: z.string(),
    realActor: z.object({ name: z.string() }),
  }),
);
console.log(`Acting as ${acting.name},`);
console.log(`  behind them: ${acting.realActor.name}`);

// 3. As Ada, he tries to approve his own change.
const decide = `${api}/approvals/${approval}/approve`;
const self = await xavier.send("POST", decide, { revision: 1 });
const { code } = self.json(z.object({ code: z.string() }));
console.log(`Approve as "Ada": ${self.status} ${code}`);
await xavier.send("POST", "/api/auth/admin/stop-impersonating");

// 4. Ada herself approves it.
const real = await ada.send("POST", decide, { revision: 1 });
console.log(`Ada approves: ${real.status}`);

// 5. The audit log finds what Xavier did as someone else.
const AuditItem = z.object({
  action: z.string(),
  entry: z.object({
    phase: z.string(),
    outcome: z.string().optional(),
    reason: z.string().optional(),
  }),
});
const audit = await ada.send("GET", `${api}/audit?realActor=${xavier.id}`);
const { items } = audit.json(z.object({ items: z.array(AuditItem) }));
for (const { action, entry } of items) {
  const result = entry.outcome
    ? `${entry.outcome}, ${entry.reason}`
    : entry.phase;
  console.log(`Audit, Xavier as Ada: ${action}, ${result}`);
}
