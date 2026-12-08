/**
 * The typed client: `createAuthClient` calling a mounted better-auth over a
 * real socket, typed by a route map generated from the app's own instance.
 *
 * ```bash
 * bun 07-client/typed-client.ts
 * bun run check:client           # the map is fresh (bun run gen:client rewrites it)
 * ```
 *
 * - The map is generated, never written: `modules/auth-openapi.ts` hands
 *   `bun-client generate --module` the document better-auth's `open-api`
 *   plugin builds for this instance (`modules/auth.ts`), so the routes,
 *   bodies and answers are this app's plugin set, the admin plugin's
 *   included. bun-auth ships no map of its own.
 * - `manifest` carries each route's declared statuses and its operation
 *   names (`client.op.signOut`). A wrong password is answered as
 *   `{ ok: false, status: 401 }`, never thrown.
 * - A browser keeps the session cookie itself (`credentials: "include"`, the
 *   default); here a small cookie jar does, through the client's `headers`
 *   and `fetch` options. better-auth checks a mutation's `Origin`, which a
 *   browser sends and Bun's `fetch` does not, so the headers add it.
 */
import type { Routes } from "./modules/auth.gen";
import { mountAuth } from "@kingsleyweb/bun-auth";
import { createAuthClient } from "@kingsleyweb/bun-auth/client";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeClientAuth } from "./modules/auth";
import { manifest } from "./modules/auth.gen";

title("createAuthClient: better-auth's routes, typed by a generated map");

const auth = makeClientAuth();
const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);
const server = await app.listen(0, "127.0.0.1");
const baseUrl = `http://127.0.0.1:${server.port}/api/auth`;

/** The cookies better-auth set, sent back as a browser would. */
const jar = new Map<string, string>();

/** Bun's `fetch`, keeping the cookies each answer sets in {@link jar}. */
async function fetchWithJar(request: Request): Promise<Response> {
  const response = await fetch(request);
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    if (pair.slice(at + 1) === "" || /max-age=0/i.test(line)) {
      jar.delete(pair.slice(0, at));
    } else {
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
  return response;
}

/** The headers a browser would add: its origin, and the cookies it holds. */
function browserHeaders(): Record<string, string> {
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  return cookie === "" ? { origin: ORIGIN } : { origin: ORIGIN, cookie };
}

const client = createAuthClient<Routes>({
  baseUrl,
  manifest,
  headers: browserHeaders,
  fetch: fetchWithJar,
  retry: false,
});

try {
  /* ------------------------------------------------------------------ */
  step("sign up: the body and the answer typed by the map");
  const up = await client.post("/sign-up/email", {
    body: { email: "ann@example.test", password: PASSWORD, name: "Ann" },
  });
  show("sign-up", up.ok ? up.data.user.email : up.status);
  checkEqual("ok", up.ok, true);
  check("a session cookie kept", jar.has("better-auth.session_token"));

  /* ------------------------------------------------------------------ */
  step("a wrong password: a declared status, answered, not thrown");
  await client.post("/sign-out", { body: {} });
  const wrong = await client.post("/sign-in/email", {
    body: { email: "ann@example.test", password: "not the password" },
  });
  show("sign-in", wrong.ok ? "ok" : { status: wrong.status });
  checkEqual("not ok", wrong.ok, false);
  checkEqual("401", wrong.ok ? 200 : wrong.status, 401);

  /* ------------------------------------------------------------------ */
  step("sign in, read the session, sign out by operation name");
  const signIn = await client.post("/sign-in/email", {
    body: { email: "ann@example.test", password: PASSWORD },
  });
  checkEqual("signed in", signIn.ok, true);

  const session = await client.get("/get-session");
  const user = session.ok ? session.data?.user : undefined;
  show("/get-session", { email: user?.email, role: user?.role });
  checkEqual("the session's user", user?.email, "ann@example.test");
  // The admin plugin's field, typed because the map was generated from an
  // instance that has the plugin.
  checkEqual("the admin plugin's role", user?.role, "user");

  const out = await client.op.signOut({ body: {} });
  checkEqual("signed out by operation name", out.ok, true);

  // Negative control: the operation names come from the manifest. A client
  // built without it has none (and checks no route's statuses, so a 401 is
  // answered as { ok: false } either way: kingsloob1/bun-node#915).
  const bare = createAuthClient<Routes>({
    baseUrl,
    headers: browserHeaders,
    fetch: fetchWithJar,
    retry: false,
  });
  await checkRejects(
    "without the manifest, op.signOut is unknown",
    () => bare.op.signOut({ body: {} }),
    { name: "ClientError", message: /No operation "signOut"/ },
  );
  const after = await client.get("/get-session");
  checkEqual("no session after", after.ok ? after.data : "error", null);

  // Compile-time: a route the instance does not serve is not in the map.
  // @ts-expect-error -- "/no-such-route" is not a route of this instance.
  void (() => client.get("/no-such-route"));
} finally {
  await app.close();
}

summary();
