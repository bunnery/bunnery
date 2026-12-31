import { z } from "zod";
import { describe, whoAmI } from "./session";
import { totp } from "./totp";

const api = "http://localhost:3000/security/api";
const json = {
  "content-type": "application/json",
  "x-bun-security-csrf": "1",
};
const as = (id: string) => ({ ...json, "x-operator": id });

// The owner makes on-call a viewer of the whole policy.
const bound = await fetch(`${api}/role-bindings`, {
  method: "POST",
  headers: as("ops-lead"),
  body: JSON.stringify({
    operator: "on-call",
    role: "viewer",
    scope: "global",
  }),
});
console.log(`on-call is a viewer: ${bound.status}`);

// The emergency account signs in with its password and a code.
const signIn = await fetch(`${api}/break-glass/session`, {
  method: "POST",
  headers: json,
  body: JSON.stringify({
    password: "replace-me-with-a-long-passphrase",
    code: totp(Bun.env.BREAK_GLASS_TOTP_SECRET ?? ""),
  }),
});
const Session = z.object({ token: z.string(), header: z.string() });
const session = Session.parse(await signIn.json());

const callers = [
  { label: "ops-lead", headers: as("ops-lead") },
  { label: "on-call", headers: as("on-call") },
  { label: "new-hire", headers: as("new-hire") },
  { label: "break-glass", headers: { [session.header]: session.token } },
];
for (const { label, headers } of callers) {
  const me = await whoAmI(api, headers);
  const facts = `roles ${me.roles.length}, breakGlass ${me.breakGlass}`;
  console.log(`${label}: ${facts}: ${describe(me)}`);
}
