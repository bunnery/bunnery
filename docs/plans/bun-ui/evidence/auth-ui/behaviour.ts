// Probe 2: what a sign-in UI has to handle, measured through `auth.handler`
// on better-auth 1.7.27: account enumeration on sign-up, sign-in and reset;
// the origin (CSRF) check; callbackURL checks (open redirects); custom-field
// validation; the rate limiter's answer; the two-factor hand-off; the link
// shapes the e-mail callbacks receive; and the error page.
// Run: bun docs/plans/bun-ui/evidence/auth-ui/behaviour.ts
import { makeAuth, sent } from "./fixture";

const ORIGIN = "http://localhost:3000";
const BASE = `${ORIGIN}/api/auth`;

type Auth = ReturnType<typeof makeAuth>;
async function call(
  auth: Auth,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string; headers: Headers }> {
  const init: RequestInit = {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    redirect: "manual",
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await auth.handler(new Request(`${BASE}${path}`, init));
  return { status: res.status, text: (await res.text()).slice(0, 220), headers: res.headers };
}
const show = (label: string, r: { status: number; text: string; headers: Headers }, extra = "") =>
  console.log(`${label.padEnd(58)} ${r.status} ${r.text}${extra}`);
const cookieOf = (r: { headers: Headers }) =>
  r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

const pw = "correct-horse-battery";

// 1. Enumeration: sign-up of an existing address, both verification modes.
for (const requireEmailVerification of [false, true]) {
  const auth = makeAuth({ requireEmailVerification });
  const first = await call(auth, "POST", "/sign-up/email", { email: "first@example.com", password: pw, name: "First" });
  show(`sign-up new (requireEmailVerification ${requireEmailVerification})`, first);
  const again = await call(auth, "POST", "/sign-up/email", { email: "first@example.com", password: pw, name: "First" });
  show(`sign-up existing (requireEmailVerification ${requireEmailVerification})`, again);
  const signIn = await call(auth, "POST", "/sign-in/email", { email: "first@example.com", password: pw });
  show(`sign-in unverified (requireEmailVerification ${requireEmailVerification})`, signIn);
}

const auth = makeAuth();
const up = await call(auth, "POST", "/sign-up/email", { email: "second@example.com", password: pw, name: "Second" });
const cookie = cookieOf(up);

// 2. Enumeration: sign-in and reset for a missing vs an existing account.
show("sign-in wrong password", await call(auth, "POST", "/sign-in/email", { email: "second@example.com", password: "wrong-password-xx" }));
show("sign-in no such account", await call(auth, "POST", "/sign-in/email", { email: "nobody@example.com", password: "wrong-password-xx" }));
show("request-password-reset existing", await call(auth, "POST", "/request-password-reset", { email: "second@example.com", redirectTo: `${ORIGIN}/auth/reset-password` }));
show("request-password-reset missing", await call(auth, "POST", "/request-password-reset", { email: "nobody@example.com", redirectTo: `${ORIGIN}/auth/reset-password` }));
show("request-password-reset untrusted redirectTo", await call(auth, "POST", "/request-password-reset", { email: "second@example.com", redirectTo: "https://evil.example/steal" }));
show("sign-up password too short", await call(auth, "POST", "/sign-up/email", { email: "short@example.com", password: "short", name: "S" }));

// 3. The origin check.
show("sign-in, untrusted Origin, no cookie", await call(auth, "POST", "/sign-in/email", { email: "second@example.com", password: pw }, { origin: "https://evil.example" }));
show("update-user, untrusted Origin, with cookie", await call(auth, "POST", "/update-user", { name: "Attacker" }, { origin: "https://evil.example", cookie }));
show("update-user, no Origin, with cookie", await call(auth, "POST", "/update-user", { name: "Attacker" }, { origin: "", cookie }));
show("update-user, own Origin, with cookie", await call(auth, "POST", "/update-user", { name: "Second B" }, { cookie }));
show("sign-in, form-encoded body", await auth.handler(new Request(`${BASE}/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: "email=second%40example.com&password=x" })).then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 160), headers: r.headers })));

// 4. callbackURL on sign-in: relative, trusted, untrusted, protocol-relative.
for (const callbackURL of ["/dashboard", `${ORIGIN}/dashboard`, "https://evil.example/", "//evil.example/", "javascript:alert(1)"]) {
  show(`sign-in callbackURL ${callbackURL}`, await call(auth, "POST", "/sign-in/email", { email: "second@example.com", password: pw, callbackURL }));
}
show("sign-in/social untrusted callbackURL", await call(auth, "POST", "/sign-in/social", { provider: "github", callbackURL: "https://evil.example/" }));
show("sign-in/social trusted callbackURL", await call(auth, "POST", "/sign-in/social", { provider: "github", callbackURL: "/dashboard", disableRedirect: true }));

// 5. Custom fields on sign-up.
const field = (label: string, extra: Record<string, unknown>) =>
  call(auth, "POST", "/sign-up/email", { email: `${label}@example.com`, password: pw, name: "F", ...extra }).then((r) => show(`sign-up field: ${label}`, r));
await field("plan-unknown", { plan: "enterprise" });
await field("seats-string", { seats: "many" });
await field("marketing-string", { marketing: "yes" });
await field("handle-short", { handle: "ab" });
await field("handle-pattern", { handle: "Not Valid" });
await field("internal-input-false", { internalScore: 99 });
await field("unknown-field", { favouriteColour: "teal" });
await field("all-good", { plan: "team", seats: 5, marketing: true, handle: "good-handle", company: "Example Org" });

// 6. Custom fields on update-user.
show("update-user handle invalid", await call(auth, "POST", "/update-user", { handle: "x" }, { cookie }));
show("update-user internalScore (input false)", await call(auth, "POST", "/update-user", { internalScore: 1 }, { cookie }));
show("update-user email (not allowed here)", await call(auth, "POST", "/update-user", { email: "x@example.com" }, { cookie }));

// 7. Link shapes the app's senders receive.
await call(auth, "POST", "/sign-in/magic-link", { email: "second@example.com", callbackURL: "/dashboard" });
await call(auth, "POST", "/send-verification-email", { email: "second@example.com", callbackURL: "/welcome" });
await call(auth, "POST", "/organization/create", { name: "Probe Org", slug: "probe-org" }, { cookie });
await call(auth, "POST", "/organization/invite-member", { email: "invitee@example.com", role: "member" }, { cookie });
for (const s of sent) {
  const d = s.data as Record<string, unknown>;
  const summary = { url: d.url, token: d.token ? "<token>" : undefined, otp: d.otp ? "<otp>" : undefined, type: d.type, id: (d.invitation as { id?: string } | undefined)?.id ? "<invitation id>" : d.id ? "<id>" : undefined, keys: Object.keys(d).join(",") };
  console.log(`sent ${s.kind.padEnd(16)} ${JSON.stringify(summary)}`);
}

// 8. The reset link's GET, and the error page.
const reset = sent.find((s) => s.kind === "reset-password");
if (reset) {
  const url = new URL(String(reset.data.url));
  const r = await auth.handler(new Request(url, { redirect: "manual" }));
  console.log(`GET reset link                                             ${r.status} location=${r.headers.get("location")}`);
  const bad = new URL(url);
  bad.searchParams.set("callbackURL", "https://evil.example/");
  const r2 = await auth.handler(new Request(bad, { redirect: "manual" }));
  console.log(`GET reset link, callbackURL rewritten to evil               ${r2.status} location=${r2.headers.get("location")} ${(await r2.text()).slice(0, 80)}`);
  const r3 = await auth.handler(new Request(`${BASE}/reset-password/not-a-token?callbackURL=${encodeURIComponent(`${ORIGIN}/auth/reset-password`)}`, { redirect: "manual" }));
  console.log(`GET reset link, bad token                                  ${r3.status} location=${r3.headers.get("location")}`);
}
const err = await auth.handler(new Request(`${BASE}/error?error=state_mismatch`));
console.log(`GET /error                                                 ${err.status} ${err.headers.get("content-type")}`);
const authE = makeAuth({ errorURL: "/auth/error" });
const errE = await authE.handler(new Request(`${BASE}/error?error=state_mismatch`, { redirect: "manual" }));
console.log(`GET /error with onAPIError.errorURL                        ${errE.status} location=${errE.headers.get("location")}`);
const vbad = await auth.handler(new Request(`${BASE}/verify-email?token=bad&callbackURL=/welcome`, { redirect: "manual" }));
console.log(`GET verify-email bad token                                 ${vbad.status} location=${vbad.headers.get("location")}`);

// 9. Two-factor hand-off.
const enable = await call(auth, "POST", "/two-factor/enable", { password: pw }, { cookie });
show("two-factor/enable", enable);
const enabledCookie = cookieOf(enable) || cookie;
const uriBody = JSON.parse((await call(auth, "POST", "/two-factor/get-totp-uri", { password: pw }, { cookie: enabledCookie })).text) as { totpURI?: string };
console.log(`get-totp-uri                                               ${uriBody.totpURI?.replace(/secret=[^&]+/, "secret=<secret>")}`);
// Not verified yet: is a second factor asked at sign-in?
show("sign-in after enable, before first verify", await call(auth, "POST", "/sign-in/email", { email: "second@example.com", password: pw }));

// 10. The rate limiter's answer.
const limited = makeAuth({ rateLimit: true });
await call(limited, "POST", "/sign-up/email", { email: "rl@example.com", password: pw, name: "R" });
let last: Awaited<ReturnType<typeof call>> | undefined;
for (let i = 0; i < 5; i++) last = await call(limited, "POST", "/sign-in/email", { email: "rl@example.com", password: "wrong-password-xx" }, { "x-forwarded-for": "10.0.0.9" });
if (last) show("sign-in 5th try, rate limit on", last, ` retry-after=${last.headers.get("x-retry-after") ?? last.headers.get("retry-after")}`);
