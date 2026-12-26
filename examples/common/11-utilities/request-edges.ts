/**
 * Request edges where @bunnery/common answers differently from older
 * versions or from Express: subdomains on public-suffix names, negotiation
 * as `accepts` 2.0 answers, a `__proto__` route parameter, and a static
 * miss's `ServeStaticError`.
 *
 * ```bash
 * bun 11-utilities/request-edges.ts
 * ```
 *
 * - **`req.subdomains`** lists the labels in front of the registrable
 *   domain, found with the public suffix list (its private section
 *   included), in the order they are written: `shop.example.co.uk` gives
 *   `["shop"]`, `me.github.io` gives `[]`. For a reserved top-level domain
 *   (`localhost`, `test`, …) the last two labels are the domain. An IP
 *   address has none.
 * - **`req.accepts()`** answers as `accepts` 2.0 (Express 5's): a parameter
 *   after `q` counts, and the first of a repeated `q` wins. An extension is
 *   looked up with `mime`'s answers (`mp4` is `video/mp4`, `exe` is
 *   `application/octet-stream`).
 * - **`req.is()`** answers `false` for a `Content-Type` whose media type is
 *   empty (`"; charset=utf-8"`), where it used to throw.
 * - **A route parameter named `__proto__`** is an ordinary own property of
 *   `req.params`: it sets nothing's prototype.
 * - **`fallthrough: false`** hands a static miss to the error handler as a
 *   `ServeStaticError`, whose `status` is typed `400 | 403 | 404` under
 *   `instanceof`.
 * - Run through the adapter's `fetch()`, with no socket.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import {
  BunHttpAdapter,
  createServeStaticHandler,
  noopLogger,
  ServeStaticError,
} from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Request edges: subdomains, negotiation, __proto__, static errors");

const root = await mkdtemp(join(tmpdir(), "bun-common-example-edges-"));
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.get("/where", (req, res) => {
  res.json(req.subdomains);
});
app.get("/negotiate", (req, res) => {
  res.json({
    pick: req.accepts(["text/html;level=1", "text/html", "json"]),
    pair: req.accepts(["json", "html"]),
    video: req.accepts("mp4"),
    program: req.accepts("exe"),
  });
});
app.post("/body", (req, res) => {
  res.json({ json: req.is("json") });
});
app.get("/tags/:__proto__", (req, res) => {
  res.json({
    params: req.params,
    own: Object.hasOwn(req.params, "__proto__"),
    // The params object's prototype is untouched.
    prototypeKept: Object.getPrototypeOf(req.params) === Object.prototype,
  });
});
const { prefix, handler } = createServeStaticHandler(root, {
  prefix: "/static",
  fallthrough: false,
});
app.all(`${prefix}/*`, handler);
/** What the error handler saw of a static error. */
let seen: { instance: boolean; status?: 400 | 403 | 404 } = { instance: false };
app.use(((err, _req, res, _next) => {
  if (err instanceof ServeStaticError) {
    // Typed `400 | 403 | 404` here.
    const status: 400 | 403 | 404 = err.status;
    seen = { instance: true, status };
    res.status(status).send("not here");
    return;
  }
  res.status(500).send("unexpected");
}) satisfies RouterErrorMiddlewareHandler);

try {
  /* ---------------------------------------------------------------- */
  step("req.subdomains on public-suffix names");
  const hosts = [
    "shop.example.co.uk",
    "api.staging.example.com",
    "me.github.io",
    "a.b.me.github.io",
    "x.tenant.localhost",
    "203.0.113.5",
  ];
  const subdomains: Record<string, unknown> = {};
  for (const host of hosts) {
    const answer = await app.fetch(new Request(`http://${host}/where`));
    subdomains[host] = await answer.json();
  }
  show("req.subdomains", subdomains);
  checkEqual("each name's labels before its registrable domain", subdomains, {
    "shop.example.co.uk": ["shop"],
    "api.staging.example.com": ["api", "staging"],
    "me.github.io": [],
    "a.b.me.github.io": ["a", "b"],
    "x.tenant.localhost": ["x"],
    "203.0.113.5": [],
  });

  /* ---------------------------------------------------------------- */
  step("negotiation as accepts 2.0 answers");
  /** What /negotiate answers for `accept`. */
  const negotiate = async (accept: string) =>
    (await (await app.fetch("/negotiate", { headers: { accept } })).json()) as {
      pick: unknown;
      pair: unknown;
      video: unknown;
      program: unknown;
    };
  const levelled = await negotiate("text/html;q=0.9;level=1, */*;q=0.1");
  checkEqual(
    "a parameter after q counts: text/html;level=1 is the match",
    levelled.pick,
    "text/html;level=1",
  );
  const repeated = await negotiate(
    "application/json;q=0.2;q=0.9, text/html;q=0.5",
  );
  checkEqual(
    "the first of a repeated q wins: JSON at 0.2 loses to HTML at 0.5",
    repeated.pair,
    "html",
  );
  const types = await negotiate("video/mp4, application/octet-stream");
  checkEqual(
    "extensions by mime's answers: mp4 is video/mp4, exe octet-stream",
    [types.video, types.program],
    ["mp4", "exe"],
  );
  const onlyMsdos = await negotiate("application/x-msdos-program");
  checkEqual(
    "exe no longer matches application/x-msdos-program",
    onlyMsdos.program,
    false,
  );

  /* ---------------------------------------------------------------- */
  step("req.is() with an empty media type");
  const empty = await app.fetch("/body", {
    method: "POST",
    headers: { "content-type": "; charset=utf-8" },
    body: "{}",
  });
  checkEqual(
    "false, not a throw",
    [empty.status, await empty.json()],
    [200, { json: false }],
  );

  /* ---------------------------------------------------------------- */
  step("a route parameter named __proto__");
  const tags = (await (await app.fetch("/tags/urgent")).json()) as Record<
    string,
    unknown
  >;
  show("GET /tags/urgent", tags);
  checkEqual(
    "an own property, the prototype untouched",
    [tags.own, tags.prototypeKept],
    [true, true],
  );

  /* ---------------------------------------------------------------- */
  step("a static miss with fallthrough: false");
  const missing = await app.fetch("/static/missing.txt");
  checkEqual("404 from the error handler", missing.status, 404);
  check(
    "the error was a ServeStaticError, status 404",
    seen.instance && seen.status === 404,
    seen,
  );
} finally {
  await rm(root, { recursive: true, force: true });
}

summary();
