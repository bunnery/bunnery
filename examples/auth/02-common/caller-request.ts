/**
 * `getAuthSession()` with the app's own `Request`, after a socket-free
 * `fetch(request)` answered or threw.
 *
 * ```bash
 * bun 02-common/caller-request.ts
 * ```
 *
 * - `router.fetch(request)` and `app.fetch(request)` serve a copy of the
 *   `Request` you pass, so `req.request` is not your object.
 *   `getAuthSession(request)` still answers the session the request
 *   resolved, through @bunnery/common's `bunRequestOf()`, for as long as you
 *   hold your `Request`.
 * - **After a throw** it answers the session the request resolved, or `null`
 *   for a request without one, so the caller's error path can say who failed.
 * - **No lookup** is still a `TypeError`: a route without
 *   `sessionMiddleware` or `requireSession`, and a `Request` that was never
 *   served (the negative control), were not looked up, which is not the same
 *   as signed out.
 * - **A request-like** (an object that is not this realm's `Request`) is
 *   served as passed, and `getAuthSession()` reads it by itself.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { ExampleAuth } from "../shared/auth";
import { getAuthSession, mountAuth, sessionMiddleware } from "@bunnery/auth";
import {
  BunHttpAdapter,
  BunRouter,
  bunRequestOf,
  noopLogger,
} from "@bunnery/common";
import { cookieOf, jsonPost, makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("getAuthSession(request) with your own Request, after fetch(request)");

const auth = makeAuth();
const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth, { warn: false });

const up = await app.fetch(
  `${ORIGIN}/api/auth/sign-up/email`,
  jsonPost({ email: "ann@example.test", password: PASSWORD, name: "Ann" }),
);
checkEqual("signed up", up.status, 200);
const cookie = cookieOf(up);

app.get(
  "/me",
  sessionMiddleware(auth),
  (_req: BunRequest, res: BunResponse) => {
    res.json({ ok: true });
  },
);
app.get("/unlooked", (_req: BunRequest, res: BunResponse) => {
  res.json({ ok: true });
});

/** A bare router: its fetch() rejects with a handler's error. */
const router = new BunRouter({ logger: noopLogger });
router.get("/broken", sessionMiddleware(auth), () => {
  throw new Error("the report failed to build");
});

/* -------------------------------------------------------------------- */
step("after app.fetch(request) answered");
const request = new Request(`${ORIGIN}/me`, { headers: { cookie } });
const me = await app.fetch(request);
checkEqual("200", me.status, 200);
check(
  "the handlers saw a copy of your Request",
  bunRequestOf(request)?.request !== request,
);
const session = getAuthSession<ExampleAuth>(request);
show("getAuthSession(request)", { email: session?.user.email });
checkEqual(
  "Ann's session, by your Request",
  session?.user.email,
  "ann@example.test",
);

/* -------------------------------------------------------------------- */
step("after the handler threw");
const failing = new Request(`${ORIGIN}/broken`, { headers: { cookie } });
await checkRejects("router.fetch() rejects", () => router.fetch(failing), {
  message: /the report failed to build/,
});
checkEqual(
  "the session that request resolved",
  getAuthSession<ExampleAuth>(failing)?.user.email,
  "ann@example.test",
);

const anonymous = new Request(`${ORIGIN}/broken`);
await checkRejects("a signed-out caller's fetch rejects too", () =>
  router.fetch(anonymous),
);
checkEqual(
  "null: looked up, and nobody signed in",
  getAuthSession<ExampleAuth>(anonymous),
  null,
);

/* -------------------------------------------------------------------- */
step("a TypeError where no lookup ran");
const unlooked = new Request(`${ORIGIN}/unlooked`, { headers: { cookie } });
checkEqual("the route answered", (await app.fetch(unlooked)).status, 200);
await checkRejects(
  "a route without sessionMiddleware",
  () => getAuthSession(unlooked),
  { name: "TypeError", message: /no session was looked up/ },
);
// Negative control: a Request that no fetch() served.
await checkRejects(
  "control: a Request that was never served",
  () => getAuthSession(new Request(`${ORIGIN}/me`, { headers: { cookie } })),
  { name: "TypeError" },
);

/* -------------------------------------------------------------------- */
step("a request-like, served as passed");
const seen: BunRequest[] = [];
const recording = new BunRouter({ logger: noopLogger });
recording.get("/broken", sessionMiddleware(auth), (req: BunRequest) => {
  seen.push(req);
  throw new Error("the report failed to build");
});
const requestLike = {
  url: `${ORIGIN}/broken`,
  method: "GET",
  headers: new Headers({ cookie }),
  signal: new AbortController().signal,
  body: null,
  bodyUsed: false,
  arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
} as unknown as Request;
await checkRejects("its fetch rejects", () => recording.fetch(requestLike));
check("the handlers saw the object itself", seen[0]?.request === requestLike);
checkEqual(
  "getAuthSession reads it",
  getAuthSession<ExampleAuth>(requestLike)?.user.email,
  "ann@example.test",
);

summary();
