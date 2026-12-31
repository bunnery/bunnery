/**
 * `bunRequestOf(request)`: the `BunRequest` a socket-free `fetch(request)`
 * served, found with the caller's own `Request` after the call answered or
 * threw.
 *
 * ```bash
 * bun 11-utilities/bun-request-of.ts
 * ```
 *
 * - **`fetch(request)` serves a copy.** The handlers see `req.request`, a
 *   copy of your `Request` made once at entry, with headers of its own. So
 *   anything kept against `req.request` (a `WeakMap` of yours) is not found
 *   with your `Request`: the first control shows the miss.
 *   `bunRequestOf(request)` answers the `BunRequest` the handlers saw, and
 *   `bunRequestOf(request)?.request` is the copy.
 * - **After a throw** it still answers, so a bare router's caller can log
 *   the request that failed (`router.fetch()` rejects with the error), and
 *   so can an adapter's, whose `fetch()` answers 500.
 * - **`undefined` for any other `Request`**: one bunnery never served, one
 *   `Bun.serve` served, and the one a `fetch(path, init)` built. For those,
 *   `req.request` is already the object the caller sees.
 * - The link is held weakly, for as long as you hold your `Request`.
 */
import type { BunRequest } from "@bunnery/common";
import {
  BunHttpAdapter,
  BunRouter,
  bunRequestOf,
  noopLogger,
} from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("bunRequestOf: the request fetch(request) served, by your own Request");

/** What each handler saw, so the example can compare it with bunRequestOf. */
const seen: BunRequest[] = [];

/** An app's own state kept against the request its handlers saw. */
const tags = new WeakMap<Request, string>();

const router = new BunRouter({ logger: noopLogger });
router.get("/hello/:name", (req, res) => {
  seen.push(req);
  req.setHeader("x-tagged", "yes");
  tags.set(req.request, `tag for ${req.params.name}`);
  res.json({ hello: req.params.name });
});
router.get("/boom", (req) => {
  seen.push(req);
  throw new Error("the handler failed");
});

/* -------------------------------------------------------------------- */
step("after fetch(request) answered");
const request = new Request("http://app.test/hello/ada");
const answer = await router.fetch(request);
checkEqual("answered 200", answer.status, 200);

const served = bunRequestOf(request);
show("bunRequestOf(request)", { path: served?.path, params: served?.params });
check("it is the BunRequest the handler saw", served === seen.at(-1));
check(
  "its request is the copy, not your Request",
  served?.request !== request && served?.request !== undefined,
);
checkEqual(
  "the handler's header is on the copy",
  served?.get("x-tagged"),
  "yes",
);
checkEqual(
  "your Request keeps the headers it had",
  request.headers.get("x-tagged"),
  null,
);

// Negative control: the app's WeakMap is keyed by the copy, so your own
// Request misses. bunRequestOf is the way from one to the other.
checkEqual(
  "control: the WeakMap misses with your Request",
  tags.get(request),
  undefined,
);
checkEqual(
  "the WeakMap hits through bunRequestOf(request)?.request",
  tags.get(bunRequestOf(request)!.request),
  "tag for ada",
);

/* -------------------------------------------------------------------- */
step("after the handler threw");
const failing = new Request("http://app.test/boom?attempt=1");
let rejected: unknown;
try {
  await router.fetch(failing);
} catch (error) {
  rejected = error;
}
checkEqual(
  "a bare router's fetch() rejects with the handler's error",
  (rejected as Error | undefined)?.message,
  "the handler failed",
);
const failed = bunRequestOf(failing);
show("the request that failed", { path: failed?.path, query: failed?.query });
check("bunRequestOf answers it", failed === seen.at(-1));
checkEqual("its path, for the log line", failed?.path, "/boom");
checkEqual("its query", failed?.query, { attempt: "1" });

const adapter = new BunHttpAdapter(0, { logger: noopLogger });
adapter.get("/boom", (req) => {
  seen.push(req);
  throw new Error("the handler failed");
});
const viaAdapter = new Request("http://app.test/boom");
const adapterAnswer = await adapter.fetch(viaAdapter);
checkEqual("an adapter's fetch() answers 500", adapterAnswer.status, 500);
check(
  "and bunRequestOf answers the request it served",
  bunRequestOf(viaAdapter) === seen.at(-1),
);

/* -------------------------------------------------------------------- */
step("undefined for any Request fetch(request) did not serve");
checkEqual(
  "a Request bunnery never served",
  bunRequestOf(new Request("http://app.test/hello/ada")),
  undefined,
);

await router.fetch("/hello/grace", { headers: { accept: "application/json" } });
const built = seen.at(-1)!;
checkEqual(
  "the Request a fetch(path, init) built",
  bunRequestOf(built.request),
  undefined,
);

const listening = new BunHttpAdapter(0, { logger: noopLogger });
listening.get("/hello/:name", (req, res) => {
  seen.push(req);
  res.json({ hello: req.params.name });
});
const server = await listening.listen(0);
try {
  const viaSocket = await fetch(`http://127.0.0.1:${server.port}/hello/linus`);
  checkEqual("a listening adapter answered", viaSocket.status, 200);
} finally {
  await listening.close();
}
checkEqual(
  "the Request a server served",
  bunRequestOf(seen.at(-1)!.request),
  undefined,
);

summary();
