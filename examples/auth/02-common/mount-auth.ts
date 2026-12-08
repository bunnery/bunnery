/**
 * better-auth on bun-common's adapter: `mountAuth` behind CORS and a trusted
 * proxy, then `requireSession` and `getAuthSession` on the app's routes. Run
 * through `app.fetch()`, the adapter's own pipeline with no socket.
 *
 * ```bash
 * bun 02-common/mount-auth.ts
 * ```
 *
 * - Mount CORS first: better-auth answers no preflight itself.
 * - With `trustProxy`, the client's address is the one the proxy forwarded,
 *   and bun-auth hands that to better-auth in `x-bun-auth-client-ip`.
 * - `requireSession(auth)` refuses with `401` without a session, and with
 *   `roles` a `403` without one of them, both as `application/problem+json`.
 *   `getAuthSession(req)` reads what it found, with no second lookup.
 */
import type { AuthRequest } from "@kingsleyweb/bun-auth";
import type { BunResponse } from "@kingsleyweb/bun-common";
import type { ExampleAuth } from "../shared/auth";
import {
  getAuthSession,
  mountAuth,
  requireSession,
} from "@kingsleyweb/bun-auth";
import { BunHttpAdapter, cors } from "@kingsleyweb/bun-common";
import { cookieOf, jsonPost, makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("mountAuth, requireSession and getAuthSession on bun-common");

/** The browser app on another origin, allowed to call the API with cookies. */
const APP = "https://app.example.test";

const auth = makeAuth();
const app = new BunHttpAdapter(0, {
  trustProxy: "loopback",
  logger: () => {},
});
app.use(cors({ origin: [APP], credentials: true }));
mountAuth(app, auth);

app.get(
  "/me",
  requireSession(auth),
  (req: AuthRequest<ExampleAuth>, res: BunResponse) => {
    res.json({ email: req.user?.email, ip: req.session?.ipAddress });
  },
);
app.get(
  "/admin",
  requireSession(auth, { roles: ["admin"] }),
  (req: AuthRequest<ExampleAuth>, res: BunResponse) => {
    // The session `requireSession` found, read again without a lookup.
    const found = getAuthSession<ExampleAuth>(req);
    res.json({ role: found?.user.role });
  },
);

/** A request that came through the proxy on loopback, for `client`. */
function viaProxy(client: string, init: RequestInit = {}) {
  return {
    ...init,
    remoteAddress: "127.0.0.1",
    headers: { ...init.headers, "x-forwarded-for": client },
  };
}

/* -------------------------------------------------------------------- */
step("a preflight from the app's origin is answered by CORS");
const preflight = await app.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
  method: "OPTIONS",
  headers: {
    origin: APP,
    "access-control-request-method": "POST",
    "access-control-request-headers": "content-type",
  },
});
show("OPTIONS", {
  status: preflight.status,
  allowOrigin: preflight.headers.get("access-control-allow-origin"),
  credentials: preflight.headers.get("access-control-allow-credentials"),
});
checkEqual("204", preflight.status, 204);
checkEqual(
  "the app's origin allowed",
  preflight.headers.get("access-control-allow-origin"),
  APP,
);
const stranger = await app.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
  method: "OPTIONS",
  headers: { origin: "https://evil.example.test" },
});
checkEqual(
  "another origin is not allowed",
  stranger.headers.get("access-control-allow-origin"),
  null,
);

/* -------------------------------------------------------------------- */
step("sign up through the mount, as the proxy forwards it");
const up = await app.fetch(
  `${ORIGIN}/api/auth/sign-up/email`,
  viaProxy(
    "198.51.100.7",
    jsonPost({ email: "ann@example.test", password: PASSWORD, name: "Ann" }),
  ),
);
const cookie = cookieOf(up);
checkEqual("signed up", up.status, 200);

/* -------------------------------------------------------------------- */
step("requireSession: 401 without a session, 200 with one");
const anonymous = await app.fetch(`${ORIGIN}/me`);
const problem = (await anonymous.json()) as { type: string };
show("/me without a cookie", { status: anonymous.status, problem });
checkEqual("401", anonymous.status, 401);
checkEqual(
  "problem+json",
  anonymous.headers.get("content-type")?.split(";")[0],
  "application/problem+json",
);
checkEqual("its type", problem.type, "urn:bun-auth:error:UNAUTHORIZED");

const me = await app.fetch(`${ORIGIN}/me`, { headers: { cookie } });
const mine = (await me.json()) as { email: string; ip: string };
show("/me with it", mine);
checkEqual("200", me.status, 200);
checkEqual("Ann", mine.email, "ann@example.test");
checkEqual("the forwarded client, not the proxy", mine.ip, "198.51.100.7");

/* -------------------------------------------------------------------- */
step("requireSession with roles: 403 until the user has one");
const refused = await app.fetch(`${ORIGIN}/admin`, { headers: { cookie } });
show("/admin as a user", refused.status);
checkEqual("403", refused.status, 403);

const found = await auth.api.getSession({ headers: new Headers({ cookie }) });
const context = await auth.$context;
await context.internalAdapter.updateUser(found!.user.id, { role: "admin" });

const allowed = await app.fetch(`${ORIGIN}/admin`, { headers: { cookie } });
const admin = (await allowed.json()) as { role: string };
show("/admin as an admin", { status: allowed.status, ...admin });
checkEqual("200", allowed.status, 200);
check("getAuthSession saw the role", admin.role === "admin", admin);

summary();
