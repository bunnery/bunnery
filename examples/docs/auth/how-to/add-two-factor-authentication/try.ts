import { z } from "zod";
import { totp } from "./totp";

const base = "http://localhost:3000";
const email = "ada@example.com";
const password = "correct horse battery staple";

let cookie = "";
async function post(path: string, body: object) {
  const response = await fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // A browser sends both; better-auth checks the origin.
      origin: base,
      cookie,
    },
    body: JSON.stringify(body),
  });
  // Keep the cookies better-auth sets, as a browser would.
  const set = response.headers.getSetCookie();
  if (set.length > 0) {
    cookie = set.map((line) => line.split(";")[0]).join("; ");
  }
  return response;
}

await post("/sign-up/email", { name: "Ada", email, password });

// 1. Turn it on: better-auth answers an address for the app.
const enabled = await post("/two-factor/enable", { password });
const Enabled = z.object({
  totpURI: z.string(),
  backupCodes: z.array(z.string()),
});
const { totpURI, backupCodes } = Enabled.parse(await enabled.json());
console.log(`Enable: ${new URL(totpURI).protocol}//totp/…`);
console.log(`Backup codes: ${backupCodes.length}`);

// 2. Ada scans it, and types the first code to confirm.
const first = await post("/two-factor/verify-totp", {
  code: totp(totpURI),
});
console.log(`Confirm with a code: ${first.status}`);

// 3. Signing in now asks for a code too.
cookie = "";
const signIn = await post("/sign-in/email", { email, password });
console.log(`Sign in: ${await signIn.text()}`);
const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`/me before the code: ${me.status}`);

const code = await post("/two-factor/verify-totp", {
  code: totp(totpURI),
});
console.log(`The code: ${code.status}`);
const after = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`/me after it: ${after.status} ${await after.text()}`);

// 4. A backup code, for the day her phone is lost.
// Each one works once: the second sign-in with it fails.
for (const attempt of ["A backup code", "The same one again"]) {
  cookie = "";
  await post("/sign-in/email", { email, password });
  const backup = await post("/two-factor/verify-backup-code", {
    code: backupCodes[0],
  });
  console.log(`${attempt}: ${backup.status}`);
}
