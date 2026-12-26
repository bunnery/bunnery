/**
 * `requestSecurity()` with the app's own `Request`, after a socket-free
 * `fetch(request)` answered or threw.
 *
 * ```bash
 * bun 01-serve/caller-request.ts
 * ```
 *
 * - `app.fetch(request)` and `router.fetch(request)` serve a copy of the
 *   `Request` you pass. `requestSecurity(request)` answers what
 *   `requestSecurity(req)` answers inside the handler (the same decision,
 *   facts and profile), through @bunnery/common's `bunRequestOf()`, for as
 *   long as you hold your `Request`.
 * - **After a throw** too, so the caller's error path can read the decision
 *   (`router.fetch()` rejects with the handler's error).
 * - `undefined` for a `Request` the engine never saw: the negative control.
 * - **A request-like** (an object that is not this realm's `Request`) is
 *   served as passed, and read by itself.
 * - `withSecurity()` on a plain `Bun.serve` forgets a request once its answer
 *   is final, so there `requestSecurity()` is `undefined` afterwards.
 */
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, BunRouter, noopLogger } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import {
  installSecurity,
  requestSecurity,
  securityMiddleware,
  securityProfile,
} from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("requestSecurity(request) with your own Request, after fetch(request)");

const security = createSecurity<BunRequest>({
  policy: { limits: [{ id: "per-ip", limit: 100, window: "1m" }] },
  logger: () => {},
});

/** What each handler read, to compare with the caller's answer. */
const inside: Array<ReturnType<typeof requestSecurity>> = [];
const seen: BunRequest[] = [];

const app = new BunHttpAdapter(0, { logger: noopLogger });
await installSecurity(app, security, { logger: () => {} });
app.post("/checkout", securityProfile("checkout"), (req, res) => {
  inside.push(requestSecurity(req));
  res.json({ ok: true });
});

/* -------------------------------------------------------------------- */
step("after app.fetch(request) answered");
const request = new Request("http://shop.test/checkout", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
});
const answer = await app.fetch(request, { remoteAddress: "198.51.100.7" });
checkEqual("200", answer.status, 200);
const outside = requestSecurity(request);
show("requestSecurity(request)", {
  profile: outside?.profile,
  routeMatched: outside?.routeMatched,
  routeKey: outside?.facts?.routeKey,
});
check("a decision, by your Request", outside?.decision !== undefined);
check(
  "the same decision the handler read",
  outside?.decision === inside[0]?.decision,
);
checkEqual("the route's profile", outside?.profile, "checkout");

/* -------------------------------------------------------------------- */
step("after the handler threw");
const router = new BunRouter({ logger: noopLogger });
router.use(securityMiddleware(security, { logger: () => {}, router }));
router.get("/report", (req) => {
  seen.push(req);
  throw new Error("the database is down");
});
const failing = new Request("http://shop.test/report");
await checkRejects(
  "router.fetch() rejects",
  () => router.fetch(failing, { remoteAddress: "198.51.100.7" }),
  { message: /the database is down/ },
);
const afterThrow = requestSecurity(failing);
checkEqual("its facts' route", afterThrow?.facts?.routeKey, "GET /report");
check(
  "what requestSecurity(req) answers",
  afterThrow?.decision === requestSecurity(seen[0])?.decision,
);
checkEqual(
  "control: undefined for a Request the engine never saw",
  requestSecurity(new Request("http://shop.test/report")),
  undefined,
);

/* -------------------------------------------------------------------- */
step("a request-like, served as passed");
const requestLike = {
  url: "http://shop.test/report",
  method: "GET",
  headers: new Headers(),
  signal: new AbortController().signal,
  body: null,
  bodyUsed: false,
  arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
} as unknown as Request;
await checkRejects("its fetch rejects", () =>
  router.fetch(requestLike, { remoteAddress: "198.51.100.8" }),
);
check("the handler saw the object itself", seen[1]?.request === requestLike);
checkEqual(
  "requestSecurity reads it",
  requestSecurity(requestLike)?.facts?.routeKey,
  "GET /report",
);

/* -------------------------------------------------------------------- */
step("withSecurity() forgets a request once its answer is final");
const plain = createSecurity<Request>({ policy: {}, logger: () => {} });
let during: ReturnType<typeof requestSecurity>;
let handed: Request | undefined;
const served = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: withSecurity(plain, (req) => {
    handed = req;
    during = requestSecurity(req);
    return new Response("ok");
  }),
});
try {
  const response = await fetch(`http://127.0.0.1:${served.port}/`);
  checkEqual("Bun.serve answered", response.status, 200);
} finally {
  await served.stop(true);
}
check("the handler read a decision", during?.decision !== undefined);
checkEqual("afterwards, undefined", requestSecurity(handed!), undefined);

security.close();
plain.close();
summary();
