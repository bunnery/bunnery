import { z } from "zod";
import { send } from "./browser";
import { totp } from "./totp";

const email = "ada@example.com";
const password = "correct horse battery staple";

// Ada signs in with her password and turns two-factor on.
await send("POST", "/api/auth/sign-in/email", { email, password });
const enable = await send("POST", "/api/auth/two-factor/enable", {
  password,
});
const { totpURI } = enable.json(z.object({ totpURI: z.string() }));
await send("POST", "/api/auth/two-factor/verify-totp", {
  code: totp(totpURI),
});
console.log("Two-factor is on");

// The risky change: publish a new security policy.
async function publish() {
  const api = "/security-api/policies/global";
  const policy = await send("GET", api);
  await send("PUT", `${api}/draft`, {
    policy: { limits: [] },
    revision: null,
  });
  const { head } = policy.json(
    z.object({ head: z.object({ id: z.string() }).nullish() }),
  );
  const expectedHead = head?.id ?? null;
  return await send("POST", `${api}/publish`, { expectedHead });
}

// Her session was made with a password alone.
const first = await publish();
const refused = first.json(
  z.object({ code: z.string(), stepUpUrl: z.string() }),
);
console.log(`Publish: ${first.status} ${refused.code}`);
console.log(`  confirm at ${refused.stepUpUrl}`);

// The popup: her password, then her authenticator code.
const step = "/api/auth-step-up";
const pass = await send("POST", `${step}/password`, { password });
const { next } = pass.json(z.object({ next: z.string() }));
console.log(`Password: ${pass.status}, next ${next}`);
const code = await send("POST", `${step}/totp`, {
  code: totp(totpURI),
});
console.log(`Code: ${code.status}`);

// The tab tries the change again, on the new session.
const again = await publish();
console.log(`Publish again: ${again.status}`);
