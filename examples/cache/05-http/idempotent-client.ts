/**
 * The typed client's idempotency keys, against `idempotency()` on the server:
 * a `POST` whose answer was lost is retried with the same key, and the server
 * answers the retry with the first answer instead of charging twice.
 *
 * ```bash
 * bun 05-http/idempotent-client.ts
 * ```
 *
 * - `idempotency: true` (the default) sends a key on the routes the manifest
 *   marks (`bun-client generate` writes the mark from the server's OpenAPI
 *   document); `"all-unsafe"` on every `POST` and `PATCH` too; `false` only
 *   on a call given `idempotencyKey`.
 * - One key per call, made before the first attempt and the same on every
 *   retry. A keyed call is retried whatever its method.
 * - `idempotencyKey` is the call's own key, such as an order id. An invalid
 *   one is a `ClientError` before anything is sent.
 * - A `409` `idempotency-key-in-flight` (the first is still running) is
 *   retried after its `Retry-After`, and gets the first answer.
 */
import type { ClientFetchInit, RouteManifest } from "@bunnery/client";
import { ClientError, createClient } from "@bunnery/client";
import { createCache, memoryDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, noopLogger, sleep } from "@bunnery/common";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The client's idempotency keys, against idempotency()");

/** The route map, written by hand. */
interface Routes {
  "POST /payments": {
    body: { amount: number };
    responses: { 201: { payment: number }; 409: { code: string } };
  };
  "POST /notes": {
    body: { text: string };
    responses: { 201: { note: number } };
  };
}

/** What `bun-client generate` would write for a route behind `idempotency()`. */
const manifest = {
  "POST /payments": {
    statuses: [201, 409],
    idempotency: { header: "Idempotency-Key", required: false },
  },
  "POST /notes": { statuses: [201] },
} as const satisfies RouteManifest<Routes>;

// The memory driver warns that it is one process only; kept off the console.
const warn = console.warn;
console.warn = () => {};
const cache = createCache({
  driver: memoryDriver(),
  namespace: "idempotent-client",
});
const once = idempotency(cache, { scope: () => "account-1" });
console.warn = warn;

const app = new BunHttpAdapter(0, { logger: noopLogger });
let payments = 0;
let notes = 0;
/** The keys each route was sent, in order. */
const keys: { payments: (string | null)[]; notes: (string | null)[] } = {
  payments: [],
  notes: [],
};

app.post("/payments", once, async (req: BunRequest, res: BunResponse) => {
  payments += 1;
  // A slow charge, so a second request with the key meets it running.
  if (req.get("x-slow") === "yes") await sleep(300);
  res.status(201).json({ payment: payments });
});
app.post("/notes", (req: BunRequest, res: BunResponse) => {
  notes += 1;
  keys.notes.push(req.get("idempotency-key") ?? null);
  res.status(201).json({ note: notes });
});

const server = await app.listen(0, "127.0.0.1");
const baseUrl = `http://127.0.0.1:${server.port}`;

/**
 * A fetch that records each payment's key and the answer's replay mark, and
 * loses the first answer of a call whose body asks for it: the server ran,
 * the client never heard.
 */
const replayed: (string | null)[] = [];
let loseNext = false;
const recordingFetch = async (
  request: Request,
  init?: ClientFetchInit,
): Promise<Response> => {
  if (request.url.endsWith("/payments"))
    keys.payments.push(request.headers.get("idempotency-key"));
  const response = await fetch(request, init);
  if (request.url.endsWith("/payments"))
    replayed.push(response.headers.get("idempotent-replayed"));
  if (loseNext) {
    loseNext = false;
    throw new TypeError("the connection dropped before the answer arrived");
  }
  return response;
};

/** A client over `recordingFetch`, with quick retries. */
function client(idempotencyMode?: boolean | "all-unsafe") {
  return createClient<Routes>({
    baseUrl,
    manifest,
    fetch: recordingFetch,
    retry: { attempts: 2, baseMs: 10, jitter: 0 },
    ...(idempotencyMode === undefined ? {} : { idempotency: idempotencyMode }),
  });
}

function reset() {
  keys.payments.length = 0;
  keys.notes.length = 0;
  replayed.length = 0;
}

try {
  /* ---------------------------------------------------------------- */
  step("A lost answer: the retry carries the same key, and is replayed");
  {
    reset();
    loseNext = true;
    const answer = await client().post("/payments", { body: { amount: 40 } });
    show("the keys sent", keys.payments);
    checkEqual(
      "the retry got the first answer",
      [answer.status, answer.ok ? answer.data.payment : 0],
      [201, 1],
    );
    checkEqual("the charge ran once", payments, 1);
    checkEqual(
      "two attempts, one key",
      [keys.payments.length, new Set(keys.payments).size],
      [2, 1],
    );
    check(
      "a random UUID",
      /^[0-9a-f-]{36}$/.test(keys.payments[0] ?? ""),
      keys.payments[0],
    );
    checkEqual("the second answer was a replay", replayed, [null, "true"]);
  }

  /* ---------------------------------------------------------------- */
  step("Each call its own key");
  reset();
  await client().post("/payments", { body: { amount: 5 } });
  await client().post("/payments", { body: { amount: 5 } });
  checkEqual("two calls, two charges", payments, 3);
  checkEqual("two different keys", new Set(keys.payments).size, 2);

  /* ---------------------------------------------------------------- */
  step('Which calls send one: true, "all-unsafe" and false');
  reset();
  await client().post("/notes", { body: { text: "unmarked" } });
  checkEqual("true: an unmarked route gets no key", keys.notes, [null]);

  reset();
  await client("all-unsafe").post("/notes", { body: { text: "any POST" } });
  check(
    '"all-unsafe": every POST gets one',
    typeof keys.notes[0] === "string",
    keys.notes,
  );

  reset();
  await client(false).post("/payments", { body: { amount: 1 } });
  checkEqual("false: not even the marked route", keys.payments, [null]);
  await client(false).post("/payments", {
    body: { amount: 1 },
    idempotencyKey: "order-41",
  });
  checkEqual(
    "unless the call gives idempotencyKey, sent bare",
    keys.payments[1],
    "order-41",
  );

  /* ---------------------------------------------------------------- */
  step("idempotencyKey: the operation's own id");
  {
    reset();
    const before = payments;
    const first = await client().post("/payments", {
      body: { amount: 9 },
      idempotencyKey: "order-42",
    });
    // A reload: a new client, the same order.
    const again = await client().post("/payments", {
      body: { amount: 9 },
      idempotencyKey: "order-42",
    });
    checkEqual(
      "the repeat after a reload is answered from the first",
      payments - before,
      1,
    );
    checkEqual(
      "with the same payment",
      [first.ok ? first.data.payment : 0, again.ok ? again.data.payment : -1],
      [before + 1, before + 1],
    );
    checkEqual("marked as a replay", replayed, [null, "true"]);

    const sentBefore = keys.payments.length;
    await checkRejects(
      'a key with a "quote" is refused before anything is sent',
      () =>
        client().post("/payments", {
          body: { amount: 9 },
          idempotencyKey: 'order "43"',
        }),
      { name: ClientError.name },
    );
    checkEqual("nothing was sent", keys.payments.length, sentBefore);
  }

  /* ---------------------------------------------------------------- */
  step("A 409 in-flight: retried after its Retry-After, then replayed");
  {
    reset();
    const before = payments;
    const slow = { "x-slow": "yes" };
    const started = Date.now();
    const [first, second] = await Promise.all([
      client().post("/payments", {
        body: { amount: 70 },
        idempotencyKey: "order-70",
        headers: slow,
      }),
      sleep(50).then(() =>
        client().post("/payments", {
          body: { amount: 70 },
          idempotencyKey: "order-70",
          headers: slow,
        }),
      ),
    ]);
    const waited = Date.now() - started;
    show("the replay marks, attempt by attempt", replayed);
    checkEqual("the charge ran once", payments - before, 1);
    checkEqual("both calls got 201", [first.status, second.status], [201, 201]);
    check(
      "the duplicate met the 409, then waited its Retry-After (1 s)",
      waited >= 900,
      `${waited} ms`,
    );
    checkEqual("its retry was a replay", replayed.at(-1), "true");
  }
} finally {
  await app.close();
  await cache.close();
}

summary();
