/**
 * What better-auth does with a password or a TOTP code checked on a request
 * that already has a session, how a session is found and ended by its id,
 * and which reads renew the browser's cookie. Run: `bun better-auth.ts`.
 */
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";

const ORIGIN = "http://localhost";
const PASSWORD = "a long passphrase!";

/** An instance with two-factor, and a caller that keeps its cookies. */
function make(options: { session?: object; limiter?: boolean } = {}) {
  const db: Record<string, any[]> = {
    user: [], session: [], account: [], verification: [], twoFactor: [], rateLimit: [],
  };
  const auth: any = betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: options.limiter === true },
    logger: { disabled: true },
    session: options.session ?? {},
    plugins: [twoFactor()],
  });
  const jar = new Map<string, string>();
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const call = async (path: string, body?: unknown) => {
    const response: Response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookie(), "x-forwarded-for": "203.0.113.5" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      if (/Max-Age=0/i.test(line)) jar.delete(pair!.slice(0, at));
      else jar.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    return { status: response.status, json: await response.json().catch(() => null) as any, cookies: response.headers.getSetCookie() };
  };
  const headers = () => new Headers({ cookie: cookie() });
  return { db, auth, call, headers };
}

/** Counts each value. */
const tally = (values: unknown[]) => JSON.stringify(Object.fromEntries([...new Set(values)].map((v) => [String(v), values.filter((x) => x === v).length])));

for (const limiter of [false, true]) {
  const { db, auth, call, headers } = make({ limiter });
  await call("/sign-up/email", { email: "a@example.test", password: PASSWORD, name: "A" });
  const enabled = await call("/two-factor/enable", { password: PASSWORD });
  const secret = new TextDecoder().decode(base32.decode(new URL(enabled.json.totpURI).searchParams.get("secret")!));
  const code = () => createOTP(secret, { period: 30, digits: 6 }).totp();
  await call("/two-factor/verify-totp", { code: await code() });
  console.log(`--- better-auth's rate limiter ${limiter ? "on" : "off"}`);
  const rows = () => db.session!.map((row) => row.id).join();
  const before = rows();
  const right = await code();
  const first = await call("/two-factor/verify-totp", { code: right });
  console.log("a right code, signed in:", first.status, "| new session:", rows() !== before, "| cookies set:", first.cookies.length);
  console.log("the same code again:", (await call("/two-factor/verify-totp", { code: right })).status);
  const wrong: number[] = [];
  for (let i = 0; i < 30; i++) wrong.push((await call("/two-factor/verify-totp", { code: "000000" })).status);
  console.log("30 wrong codes:", tally(wrong), "| then a right one:", (await call("/two-factor/verify-totp", { code: await code() })).status);
  const api: string[] = [];
  for (let i = 0; i < 10; i++) api.push(await auth.api.verifyTOTP({ body: { code: "000000" }, headers: headers() }).then(() => "ok", (error: any) => error.body?.code));
  console.log("10 wrong codes through auth.api:", tally(api), "| right:", await auth.api.verifyTOTP({ body: { code: await code() }, headers: headers() }).then(() => "ok", (error: any) => error.body?.code));
  console.log("auth.api.verifyPassword right:", JSON.stringify(await auth.api.verifyPassword({ body: { password: PASSWORD }, headers: headers() })), "| wrong:", await auth.api.verifyPassword({ body: { password: "not this one!" }, headers: headers() }).catch((error: any) => error.body?.code), "| new session:", rows() !== before);
}

{
  const { db, auth, call, headers } = make({ session: { cookieCache: { enabled: true, maxAge: 300 } } });
  await call("/sign-up/email", { email: "a@example.test", password: PASSWORD, name: "A" });
  const found = await auth.api.getSession({ headers: headers() });
  const context = await auth.$context;
  const listed = (await context.internalAdapter.listSessions(found.user.id)).find((row: any) => row.id === found.session.id);
  console.log("--- ending a session by its id (cookie cache on)");
  console.log("found by id:", listed?.token === found.session.token);
  await context.internalAdapter.deleteSession(listed.token);
  console.log("rows left:", db.session!.length, "| getSession still answers:", (await auth.api.getSession({ headers: headers() })) !== null);
  const out = await call("/sign-out", {});
  console.log("then POST /sign-out with the old cookie:", out.status, "| cookies cleared:", out.cookies.filter((line) => /Max-Age=0/i.test(line)).map((line) => line.split("=")[0]).join(", "));
  console.log("getSession with what is left:", (await auth.api.getSession({ headers: headers() })) !== null);
}

{
  const { auth, call, headers } = make({ session: { expiresIn: 60, updateAge: 0 } });
  await call("/sign-up/email", { email: "a@example.test", password: PASSWORD, name: "A" });
  console.log("--- renewing the browser's cookie");
  const inProcess = await auth.api.getSession({ headers: headers() });
  console.log("in process, as authOperator reads it: a session and no response to carry a cookie:", inProcess !== null);
  const served = await call("/get-session");
  console.log("GET /api/auth/get-session sets the cookie again:", served.cookies.filter((line) => line.includes("session_token")).map((line) => /Max-Age=\d+/.exec(line)?.[0]).join());
}
process.exit(0);
