/**
 * `idempotency(cache, options)` of `@bunnery/cache/http`: each answer of its
 * table and each option, asserted on a `BunRouter` with no socket.
 *
 * ```bash
 * bun 05-http/idempotency-options.ts
 * ```
 *
 * - `required: true` refuses a key-less `POST` (`400 idempotency-key-missing`);
 *   an empty, too long or non-ASCII key is `400 idempotency-key-invalid`;
 *   `scope(req)` answering `undefined` is a `401`.
 * - A duplicate while the first still runs is `409 idempotency-key-in-flight`
 *   with `Retry-After: 1`, or with `inFlight: { wait }` the first's answer
 *   once it finishes.
 * - A streamed answer is kept "done, not replayable" (`409
 *   idempotency-response-unreplayable`), unless `streams: { buffer }` keeps
 *   it as it is sent.
 * - `fingerprint`, `store`, `replayHeaders`, `replayedHeader`, `header`,
 *   `methods`, `maxKeyLength` and `ttl` each change what is kept or
 *   replayed; `Set-Cookie` is never replayed; a 5xx or a throw releases the
 *   key, so a retry runs again.
 * - `key: (req) => …` reads the key from elsewhere, such as a body field:
 *   the same field is replayed whatever header comes with it, a body
 *   without it passes through (or, `required`, is 400). Not with `header`.
 * - `scope: "global"` shares one key space and warns.
 */
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import type { IdempotencyOptions } from "@bunnery/cache/http";
import { idempotency } from "@bunnery/cache/http";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("idempotency(): its answers and options");

// One clock for the cache and its driver, as fakeClock() is used in tests.
let clock = Date.UTC(2026, 11, 25, 9, 0, 0);
let apps = 0;
const caches: ReturnType<typeof createCache>[] = [];

/** What the middleware warned on the console while `run` ran. */
async function warningsOf(run: () => unknown) {
  const said: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => said.push(args.map(String).join(" "));
  try {
    await run();
  } finally {
    console.warn = original;
  }
  return said;
}

/** An app whose `POST /pay` counts its runs, behind `idempotency(cache, options)`. */
function app(options: Partial<IdempotencyOptions> = {}) {
  let runs = 0;
  const rest = options;
  // A cache of its own per app, so no two apps share a key.
  apps += 1;
  const cache = createCache({
    driver: memoryDriver({ now: () => clock }),
    namespace: `idempotency-options-${apps}`,
    now: () => clock,
  });
  caches.push(cache);
  // The adapter's final error handler answers a throw with a 500.
  const router = new BunHttpAdapter(0, { logger: noopLogger });
  // The memory driver is one process only, and says so outside tests: the
  // last step shows that warning; here it is kept off the console.
  const warn = console.warn;
  console.warn = () => {};
  const once = idempotency(cache, {
    scope: (req) => req.headersObj.get("x-user") ?? undefined,
    ...rest,
  });
  console.warn = warn;
  router.post("/pay", once, async (req, res) => {
    runs += 1;
    const n = runs;
    const delay = Number(req.headersObj.get("x-delay") ?? 0);
    if (delay > 0) await Bun.sleep(delay);
    if (req.headersObj.get("x-fail") === "throw")
      throw new Error("provider down");
    if (req.headersObj.get("x-fail") === "503")
      return res.status(503).json({ n });
    res.cookie("receipt", `r${n}`);
    res.setHeader("x-trace", `t${n}`);
    res.status(201).json({ n });
  });
  router.post("/stream", once, (_req, res) => {
    runs += 1;
    res.status(200).type("text");
    res.write("part one, ");
    void res.end("part two");
  });
  router.put("/pay", once, (_req, res) => {
    runs += 1;
    res.json({ put: runs });
  });
  const send = (
    key: string | null,
    {
      user = "ada",
      body = '{"amount":5}',
      headers = {},
      path = "/pay",
      method = "POST",
    }: {
      user?: string | null;
      body?: string;
      headers?: Record<string, string>;
      path?: string;
      method?: string;
    } = {},
  ) =>
    router.fetch(path, {
      method,
      body,
      headers: {
        "content-type": "application/json",
        ...(user === null ? {} : { "x-user": user }),
        ...(key === null ? {} : { [rest.header ?? "idempotency-key"]: key }),
        ...headers,
      },
    });
  return { send, runs: () => runs };
}

const code = async (response: Response) =>
  ((await response.clone().json()) as { code?: string }).code;

/* ------------------------------------------------------------------ */
step("The refusals");

const strict = app({ required: true, maxKeyLength: 16 });
let r = await strict.send(null);
checkEqual("required: no key → 400", r.status, 400);
checkEqual("idempotency-key-missing", await code(r), "idempotency-key-missing");
for (const [why, key] of [
  ["empty", ""],
  ["longer than maxKeyLength", "k".repeat(17)],
  ["not visible ASCII", "clé-41"],
] as const) {
  r = await strict.send(key);
  checkEqual(
    `${why}: idempotency-key-invalid`,
    [r.status, await code(r)],
    [400, "idempotency-key-invalid"],
  );
}
checkEqual(
  "scope(req) undefined → 401",
  (await strict.send("k1", { user: null })).status,
  401,
);
checkEqual("nothing ran", strict.runs(), 0);

/* ------------------------------------------------------------------ */
step("Replays, Set-Cookie, a reused key, and releases");

const plain = app();
const first = await plain.send('"order-41"');
checkEqual("first run: 201", first.status, 201);
const again = await plain.send("order-41");
checkEqual("quoted and bare name one key: the same body", await again.json(), {
  n: 1,
});
checkEqual(
  "Idempotent-Replayed: true",
  again.headers.get("idempotent-replayed"),
  "true",
);
checkEqual(
  "Set-Cookie is never replayed",
  again.headers.get("set-cookie"),
  null,
);
checkEqual("other headers are", again.headers.get("x-trace"), "t1");
r = await plain.send("order-41", { body: '{"amount":500}' });
checkEqual(
  "another body, same key: 422 idempotency-key-reused",
  [r.status, await code(r)],
  [422, "idempotency-key-reused"],
);
checkEqual(
  "another caller's key space: runs",
  (await plain.send("order-41", { user: "bob" })).status,
  201,
);
checkEqual(
  "a PUT passes through untouched (not in methods)",
  (await plain.send("p1", { method: "PUT" })).headers.get(
    "idempotent-replayed",
  ),
  null,
);

await plain.send("fail-1", { headers: { "x-fail": "503" } });
const retried = await plain.send("fail-1");
checkEqual("a 5xx released the key: the retry runs", retried.status, 201);
await plain
  .send("fail-2", { headers: { "x-fail": "throw" } })
  .catch(() => undefined);
checkEqual("so does a throw", (await plain.send("fail-2")).status, 201);

/* ------------------------------------------------------------------ */
step("In flight: 409, or inFlight: { wait }");

const racing = app();
const slow = racing.send("race", { headers: { "x-delay": "150" } });
await Bun.sleep(20);
r = await racing.send("race");
checkEqual(
  "409 idempotency-key-in-flight",
  [r.status, await code(r)],
  [409, "idempotency-key-in-flight"],
);
checkEqual("Retry-After: 1", r.headers.get("retry-after"), "1");
await slow;
const waiting = app({ inFlight: { wait: 2_000 } });
// Read the first answer as a client would: it is kept once it is sent.
const leader = waiting
  .send("race", { headers: { "x-delay": "150" } })
  .then((response) => response.text());
await Bun.sleep(20);
const follower = await waiting.send("race");
await leader;
checkEqual(
  "held, then the first's answer",
  [
    follower.status,
    follower.headers.get("idempotent-replayed"),
    await code(follower),
  ],
  [201, "true", undefined],
);
checkEqual("one run", waiting.runs(), 1);

/* ------------------------------------------------------------------ */
step("Streams: refused, or streams: { buffer }");

const refusing = app();
await (await refusing.send("s1", { path: "/stream" })).text();
r = await refusing.send("s1", { path: "/stream" });
checkEqual(
  "409 idempotency-response-unreplayable",
  [r.status, await code(r)],
  [409, "idempotency-response-unreplayable"],
);
checkEqual("and it never ran again", refusing.runs(), 1);
const buffering = app({ streams: { buffer: 64 * 1024 } });
checkEqual(
  "the first answer, streamed",
  await (await buffering.send("s1", { path: "/stream" })).text(),
  "part one, part two",
);
r = await buffering.send("s1", { path: "/stream" });
checkEqual(
  "kept as it was sent, replayed",
  await r.text(),
  "part one, part two",
);

/* ------------------------------------------------------------------ */
step("fingerprint, store, replayHeaders, replayedHeader, header, ttl");

const loose = app({ fingerprint: false });
await loose.send("f1");
checkEqual(
  "fingerprint: false — another body replays",
  (await loose.send("f1", { body: '{"amount":9}' })).headers.get(
    "idempotent-replayed",
  ),
  "true",
);
const byAmount = app({
  fingerprint: async (req) =>
    String(
      ((await req.webRequest().clone().json()) as { amount: number }).amount,
    ),
});
await byAmount.send("f2");
checkEqual(
  "a custom fingerprint: same amount, other spacing, replays",
  (await byAmount.send("f2", { body: '{ "amount": 5 }' })).headers.get(
    "idempotent-replayed",
  ),
  "true",
);

const keepAll = app({ store: () => false });
await keepAll.send("k1");
checkEqual(
  "store: () => false — nothing kept, the retry runs",
  (await keepAll.send("k1")).headers.get("idempotent-replayed"),
  null,
);

const renamed = app({
  replayHeaders: { omit: ["x-trace"] },
  replayedHeader: "x-replayed",
  header: "x-request-key",
});
await renamed.send("h1");
const renamedReplay = await renamed.send("h1");
checkEqual(
  "header: x-request-key carries the key; replayedHeader renamed",
  renamedReplay.headers.get("x-replayed"),
  "true",
);
checkEqual(
  "replayHeaders.omit leaves x-trace out",
  renamedReplay.headers.get("x-trace"),
  null,
);
const unmarked = app({ replayedHeader: false });
await unmarked.send("u1");
const unmarkedReplay = await unmarked.send("u1");
checkEqual(
  "replayedHeader: false — no mark, the same body",
  [
    unmarkedReplay.headers.get("idempotent-replayed"),
    await unmarkedReplay.json(),
  ],
  [null, { n: 1 }],
);

const shortLived = app({ ttl: 60_000 });
await shortLived.send("t1");
clock += 61_000;
checkEqual(
  "past ttl, the key runs again",
  (await shortLived.send("t1")).headers.get("idempotent-replayed"),
  null,
);

/* ------------------------------------------------------------------ */
step("key: the key read from the body instead of a header");

/** The `paymentId` of a JSON body the adapter parsed. */
const paymentIdOf = (req: BunRequest): string | undefined => {
  const body = req.body;
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    ArrayBuffer.isView(body)
  ) {
    return undefined;
  }
  const id = body.paymentId;
  return typeof id === "string" ? id : undefined;
};
const byBody = app({ key: paymentIdOf });
const paid = '{"amount":5,"paymentId":"p-1"}';
const firstPaid = await byBody.send(null, { body: paid });
const paidAgain = await byBody.send(null, {
  body: paid,
  headers: { "idempotency-key": "ignored" },
});
checkEqual(
  "the same paymentId is replayed, whatever header comes with it",
  [
    firstPaid.status,
    paidAgain.headers.get("idempotent-replayed"),
    byBody.runs(),
  ],
  [201, "true", 1],
);
await byBody.send(null, { body: '{"amount":5,"paymentId":"p-2"}' });
checkEqual("another paymentId runs again", byBody.runs(), 2);
await byBody.send(null, { body: '{"amount":5}' });
checkEqual("a body with none passes through", byBody.runs(), 3);
const byBodyStrict = app({ key: paymentIdOf, required: true });
const noId = await byBodyStrict.send(null, { body: '{"amount":5}' });
checkEqual(
  "required: a body without one is 400 idempotency-key-missing",
  [noId.status, await code(noId)],
  [400, "idempotency-key-missing"],
);

/* ------------------------------------------------------------------ */
step('scope: "global", and bad options');

const cache = caches[0];
const said = await warningsOf(() => idempotency(cache, { scope: "global" }));
check(
  "a shared key space warns",
  said.some((line) => line.includes('scope "global" shares one key space')),
  said,
);
check(
  "and the memory driver, one process only, says so outside tests",
  said.some((line) => line.includes("one process only")),
  said,
);
await checkRejects("no scope", () => idempotency(cache, {} as never), {
  name: "ConfigError",
});
await checkRejects(
  "key and header together",
  () =>
    idempotency(cache, {
      scope: "global",
      key: paymentIdOf,
      header: "x-key",
    }),
  { name: "ConfigError" },
);
await checkRejects(
  "ttl of 0",
  () => idempotency(cache, { scope: "global", ttl: 0 }),
  { name: "ConfigError" },
);
await checkRejects(
  "an empty methods list",
  () => idempotency(cache, { scope: "global", methods: [] }),
  { name: "ConfigError" },
);

for (const each of caches) await each.close();
summary();
