import { z } from "zod";
import { totp } from "./totp";

const api = "http://localhost:3000/admin/security-api";
const password = Bun.argv[2] ?? "";
// This script plays the authenticator app.
const secret = Bun.env.BREAK_GLASS_TOTP_SECRET ?? "";

const signIn = (code: string) =>
  fetch(`${api}/break-glass/session`, {
    method: "POST",
    // Like every change, it carries the dashboard's CSRF header.
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
    },
    body: JSON.stringify({ password, code }),
  });

const wrong = await signIn("000000");
console.log(`A wrong code: ${wrong.status}`);

const code = totp(secret);
const answer = await signIn(code);
const Session = z.object({
  token: z.string(),
  header: z.string(),
  expiresAt: z.number(),
});
const session = Session.parse(await answer.json());
const minutes = Math.round((session.expiresAt - Date.now()) / 60_000);
console.log(
  `The right code: ${answer.status}, for ${minutes} minutes, in ${session.header}`,
);

const asBreakGlass = {
  [session.header]: session.token,
  "content-type": "application/json",
  "x-bun-security-csrf": "1",
};
const me = await fetch(`${api}/operators/me`, { headers: asBreakGlass });
const { id } = z.object({ id: z.string() }).parse(await me.json());
console.log(`Signed in as: ${id}`);

// It acts as an owner: ban the address that is attacking you.
const ban = await fetch(`${api}/bans`, {
  method: "POST",
  headers: asBreakGlass,
  body: JSON.stringify({
    ip: "203.0.113.7",
    reason: "Attacking during the outage",
  }),
});
console.log(`A ban: ${ban.status}`);

const again = await signIn(code);
console.log(`The same code again: ${again.status}`);
