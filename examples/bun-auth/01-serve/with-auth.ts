/**
 * better-auth on a plain `Bun.serve`: `withAuth` answers its routes and hands
 * every other request to the app, on a real socket.
 *
 * ```bash
 * bun 01-serve/with-auth.ts
 * ```
 *
 * - `withAuth(auth, fetch)` answers requests under the instance's base path
 *   (`/api/auth`) with `auth.handler`, and passes the rest to `fetch`.
 * - It sets `x-bun-auth-client-ip` to the socket peer, replacing any copy the
 *   client sent, so better-auth's rate limiter and the session's `ipAddress`
 *   see the real client. Behind a proxy every client is the proxy: mount on
 *   bun-common's adapter with `trustProxy` instead (`02-common`).
 */
import { withAuth } from "@kingsleyweb/bun-auth/serve";
import { cookieOf, jsonPost, makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("withAuth on a plain Bun.serve");

const auth = makeAuth();

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: withAuth(auth, async (request) => {
    // The app's own routes: read the session in process, no HTTP round trip.
    const found = await auth.api.getSession({ headers: request.headers });
    return Response.json({
      path: new URL(request.url).pathname,
      email: found?.user.email ?? null,
    });
  }),
});
const base = `http://127.0.0.1:${server.port}`;

/** A forged client address, as a client trying to dodge the limiter would send. */
const FORGED = "203.0.113.66";

try {
  /* ------------------------------------------------------------------ */
  step("sign up through better-auth's route");
  const up = await fetch(
    `${base}/api/auth/sign-up/email`,
    jsonPost(
      { email: "ann@example.test", password: PASSWORD, name: "Ann" },
      { "x-bun-auth-client-ip": FORGED },
    ),
  );
  const cookie = cookieOf(up);
  show("sign-up", up.status);
  checkEqual("200 from better-auth", up.status, 200);
  check("a session cookie", cookie.includes("better-auth.session_token="));

  /* ------------------------------------------------------------------ */
  step("the app's routes see the session");
  const me = await fetch(`${base}/me`, { headers: { cookie } });
  const body = (await me.json()) as { path: string; email: string | null };
  show("/me with the cookie", body);
  checkEqual("the app answered", body.path, "/me");
  checkEqual("signed in as Ann", body.email, "ann@example.test");

  const anonymous = (await (await fetch(`${base}/me`)).json()) as {
    email: string | null;
  };
  show("/me without it", anonymous);
  checkEqual("no session without the cookie", anonymous.email, null);

  /* ------------------------------------------------------------------ */
  step("the session records the socket peer, not the forged header");
  const found = await auth.api.getSession({ headers: new Headers({ cookie }) });
  show("session.ipAddress", found?.session.ipAddress);
  checkEqual("the peer's address", found?.session.ipAddress, "127.0.0.1");

  // Negative control: the same request straight to `auth.handler`, which
  // trusts whatever the header says.
  const direct = await auth.handler(
    new Request(
      `${ORIGIN}/api/auth/sign-up/email`,
      jsonPost(
        { email: "bob@example.test", password: PASSWORD, name: "Bob" },
        { "x-bun-auth-client-ip": FORGED },
      ),
    ),
  );
  const bob = await auth.api.getSession({
    headers: new Headers({ cookie: cookieOf(direct) }),
  });
  show("without withAuth, session.ipAddress", bob?.session.ipAddress);
  checkEqual(
    "the forged address goes through without withAuth",
    bob?.session.ipAddress,
    FORGED,
  );
} finally {
  await server.stop(true);
}

summary();
