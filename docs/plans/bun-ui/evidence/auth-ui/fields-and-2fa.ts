// Probe 3: what better-auth 1.7.27 stores for an additional field given the
// wrong type (probe 2 showed it answers 200), whether a field's Standard
// Schema validator can describe itself as JSON Schema (the source a UI could
// derive its rules from), the rate limiter's headers, and the two-factor
// hand-off once an authenticator is verified.
// Run: bun docs/plans/bun-ui/evidence/auth-ui/fields-and-2fa.ts
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { z } from "zod";
import { makeAuth } from "./fixture";

const ORIGIN = "http://localhost:3000";
const BASE = `${ORIGIN}/api/auth`;
const pw = "correct-horse-battery";
type Auth = ReturnType<typeof makeAuth>;
const post = (auth: Auth, path: string, body: unknown, headers: Record<string, string> = {}) =>
  auth.handler(new Request(`${BASE}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

// 1. Stored values for wrong-typed fields.
const auth = makeAuth();
const res = await post(auth, "/sign-up/email", { email: "typed@example.com", password: pw, name: "T", plan: "enterprise", seats: "many", marketing: "yes", favouriteColour: "teal" });
const { user } = (await res.json()) as { user: Record<string, unknown> };
const ctx = await auth.$context;
const stored = (await ctx.internalAdapter.findUserById(String(user.id))) as Record<string, unknown> | null;
console.log("sign-up status", res.status);
for (const key of ["plan", "seats", "marketing", "favouriteColour"]) {
  console.log(`stored ${key.padEnd(16)} ${JSON.stringify(stored?.[key])} (${typeof stored?.[key]})`);
}

// 2. A field validator as JSON Schema (Standard JSON Schema, zod 4.6).
const handle = z.string().min(3).max(20).regex(/^[a-z0-9-]+$/);
const std = (handle as unknown as { "~standard": { jsonSchema?: { input: (o: { target: string }) => unknown } } })["~standard"];
console.log("zod ~standard.jsonSchema present:", typeof std.jsonSchema?.input === "function");
if (std.jsonSchema) console.log("zod handle as JSON Schema:", JSON.stringify(std.jsonSchema.input({ target: "draft-2020-12" })));
console.log("zod enum as JSON Schema:", JSON.stringify((z.enum(["free", "team"]) as unknown as { "~standard": { jsonSchema: { input: (o: { target: string }) => unknown } } })["~standard"].jsonSchema.input({ target: "draft-2020-12" })));

// 3. The rate limiter's headers.
const limited = makeAuth({ rateLimit: true });
let last: Response | undefined;
for (let i = 0; i < 4; i++) last = await post(limited, "/sign-in/email", { email: "x@example.com", password: "wrong-password-xx" });
console.log("429 headers:", JSON.stringify([...(last?.headers.entries() ?? [])].filter(([k]) => k.includes("retry") || k.includes("rate"))));

// 4. The two-factor hand-off.
const up = await post(auth, "/sign-up/email", { email: "mfa@example.com", password: pw, name: "M" });
let cookie = cookieOf(up);
const enable = await post(auth, "/two-factor/enable", { password: pw }, { cookie });
const { totpURI, backupCodes } = (await enable.json()) as { totpURI: string; backupCodes: string[] };
cookie = cookieOf(enable) || cookie;
const secret = new URL(totpURI).searchParams.get("secret")!;
// The URI carries the raw secret base32-encoded; createOTP takes the raw secret.
const raw = new TextDecoder().decode(base32.decode(secret));
const code = await createOTP(raw).totp();
const verify = await post(auth, "/two-factor/verify-totp", { code }, { cookie });
console.log("first verify-totp (turns it on):", verify.status, (await verify.text()).slice(0, 80));
const signIn = await post(auth, "/sign-in/email", { email: "mfa@example.com", password: pw, callbackURL: "/dashboard" });
const signInBody = await signIn.text();
console.log("sign-in with two-factor on:", signIn.status, signInBody.slice(0, 120));
console.log("  cookies set:", signIn.headers.getSetCookie().map((c) => c.split("=")[0]).join(", "));
const twoFactorCookie = cookieOf(signIn);
const wrong = await post(auth, "/two-factor/verify-totp", { code: "000000" }, { cookie: twoFactorCookie });
console.log("verify-totp wrong code:", wrong.status, (await wrong.text()).slice(0, 120));
const backup = await post(auth, "/two-factor/verify-backup-code", { code: backupCodes[0] }, { cookie: twoFactorCookie });
console.log("verify-backup-code:", backup.status, (await backup.text()).slice(0, 80), "| session cookie set:", backup.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token")));
const otp = await post(auth, "/two-factor/send-otp", {}, { cookie: twoFactorCookie });
console.log("send-otp after the sign-in finished:", otp.status, (await otp.text()).slice(0, 100));
