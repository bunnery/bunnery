/**
 * Idempotency keys in a Nest app: `@Idempotent()` marks a route, and
 * `BunIdempotencyInterceptor`, applied to every route with
 * `APP_INTERCEPTOR`, answers a retry with the first response. Each step is
 * asserted.
 *
 * ```bash
 * bun 11-cache/idempotency.ts   # from examples/nest
 * ```
 *
 * - **It runs after the guards**, so `scope` reads the user a guard put on
 *   the request: two users' same key are two payments, and a request with
 *   no user is `401`.
 * - **A retry** gets the first answer, marked `Idempotent-Replayed: true`,
 *   and the handler does not run. The same key with another body is `422
 *   idempotency-key-reused`; `required: true` refuses a key-less request
 *   with `400 idempotency-key-missing`; a duplicate while the first still
 *   runs is `409 idempotency-key-in-flight` with `Retry-After`.
 * - **What is kept** is the answer as it goes out, an exception filter's
 *   included: a 4xx (Nest's own, or `@Validate`'s) is replayed, a 5xx is
 *   released so the retry runs again.
 * - **`cache`** names a cache from `BunCacheModule.forRoot({ name })`;
 *   without `BunCacheModule` the first marked request fails with
 *   `CacheNotReadyError`, and the handler does not run.
 * - A route without `@Idempotent()` passes through the global interceptor.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { INestApplication, Type } from "@nestjs/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { Idempotent } from "@bunnery/nest/cache";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { AppModule } from "./modules/app/app.module";
import { NoCacheModule } from "./modules/app/no-cache.module";
import { PaymentsService } from "./modules/payments/payments.service";

title("Idempotency keys in a Nest app");

/** Starts `module` on port 0. */
async function start(module: Type): Promise<{
  app: INestApplication;
  adapter: BunHttpAdapter;
  payments: PaymentsService;
}> {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, { logger: false });
  await app.listen(0);
  return { app, adapter, payments: app.get(PaymentsService) };
}

/** An answer's status, `code` (for a problem), replay mark and body. */
interface Answer {
  /** The HTTP status. */
  status: number;
  /** The parsed JSON body. */
  body: Record<string, unknown>;
  /** The `Idempotent-Replayed` header, or `null`. */
  replayed: string | null;
  /** The `Retry-After` header, or `null`. */
  retryAfter: string | null;
}

/** What was said on the console's warn line: kept here, and checked. */
const warned: string[] = [];
console.warn = (...args: unknown[]) => {
  warned.push(args.map(String).join(" "));
};

const { app, adapter, payments } = await start(AppModule);

/** `POST path` with `body`, as `user` (none: no `x-user`) and with `key` (none: no header). */
async function post(
  path: string,
  options: { key?: string; user?: string; body?: unknown } = {},
): Promise<Answer> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (options.key !== undefined) headers["idempotency-key"] = options.key;
  if (options.user !== undefined) headers["x-user"] = options.user;
  const response = await adapter.fetch(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(options.body ?? {}),
  });
  // The answer is kept as it is sent; reading the body is what finishes it.
  const text = await response.text();
  // The record is written just after the answer goes out.
  await Bun.sleep(10);
  return {
    status: response.status,
    body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>),
    replayed: response.headers.get("idempotent-replayed"),
    retryAfter: response.headers.get("retry-after"),
  };
}

try {
  /* ---------------------------------------------------------------- */
  step("A retry gets the first answer; the handler runs once");

  const first = await post("/payments", {
    key: "order-1",
    user: "ada",
    body: { amount: 40 },
  });
  checkEqual(
    "the payment",
    [first.status, first.body],
    [201, { run: 1, amount: 40 }],
  );
  const retry = await post("/payments", {
    key: "order-1",
    user: "ada",
    body: { amount: 40 },
  });
  checkEqual("the retry: the same receipt", retry.body, { run: 1, amount: 40 });
  checkEqual("marked Idempotent-Replayed: true", retry.replayed, "true");
  checkEqual("the handler ran once", payments.count("pay"), 1);

  /* ---------------------------------------------------------------- */
  step("scope reads the guard's user");

  const bob = await post("/payments", {
    key: "order-1",
    user: "bob",
    body: { amount: 40 },
  });
  checkEqual(
    "another user's same key is another payment",
    [bob.status, bob.body, bob.replayed],
    [201, { run: 2, amount: 40 }, null],
  );
  const nobody = await post("/payments", {
    key: "order-1",
    body: { amount: 40 },
  });
  checkEqual("no user: 401", nobody.status, 401);
  checkEqual("and the handler did not run", payments.count("pay"), 2);

  /* ---------------------------------------------------------------- */
  step("The refusals: reused, missing, in flight");

  const reused = await post("/payments", {
    key: "order-1",
    user: "ada",
    body: { amount: 99 },
  });
  checkEqual(
    "the same key, another body: 422 idempotency-key-reused",
    [reused.status, reused.body.code],
    [422, "idempotency-key-reused"],
  );
  const missing = await post("/payments/strict", { user: "ada" });
  checkEqual(
    "required: true, no key: 400 idempotency-key-missing",
    [missing.status, missing.body.code],
    [400, "idempotency-key-missing"],
  );
  checkEqual("strict did not run", payments.count("strict"), 0);
  const loose = await post("/payments", { user: "ada", body: { amount: 5 } });
  checkEqual("without required, no key just runs", loose.status, 201);

  const pending = post("/payments/slow", { key: "slow-1", user: "ada" });
  await Bun.sleep(50);
  const duplicate = await post("/payments/slow", {
    key: "slow-1",
    user: "ada",
  });
  checkEqual(
    "a duplicate while the first runs: 409 idempotency-key-in-flight",
    [duplicate.status, duplicate.body.code],
    [409, "idempotency-key-in-flight"],
  );
  check(
    "with Retry-After",
    duplicate.retryAfter !== null,
    duplicate.retryAfter,
  );
  payments.release();
  checkEqual("the first then answers", (await pending).body, { run: 1 });

  /* ---------------------------------------------------------------- */
  step("What is kept: a 4xx is replayed, a 5xx released");

  const refused = await post("/payments/refused", {
    key: "card-1",
    user: "ada",
  });
  const refusedAgain = await post("/payments/refused", {
    key: "card-1",
    user: "ada",
  });
  checkEqual(
    "Nest's 400 is replayed",
    [refusedAgain.status, refusedAgain.replayed, refusedAgain.body.message],
    [400, "true", refused.body.message],
  );
  checkEqual("the handler ran once", payments.count("refused"), 1);

  const invalid = await post("/payments", {
    key: "bad-amount",
    user: "ada",
    body: { amount: -1 },
  });
  const invalidAgain = await post("/payments", {
    key: "bad-amount",
    user: "ada",
    body: { amount: -1 },
  });
  checkEqual(
    "@Validate's 400 comes after the interceptor, so it is kept too",
    [invalid.status, invalidAgain.status, invalidAgain.replayed],
    [400, 400, "true"],
  );

  await post("/payments/failing", { key: "down-1", user: "ada" });
  const failedAgain = await post("/payments/failing", {
    key: "down-1",
    user: "ada",
  });
  checkEqual(
    "a 503 is released: the retry runs again",
    [failedAgain.status, failedAgain.replayed, payments.count("failing")],
    [503, null, 2],
  );

  /* ---------------------------------------------------------------- */
  step("A named cache, scope: global, and an unmarked route");

  const globalAda = await post("/payments/global", { key: "g-1", user: "ada" });
  const globalBob = await post("/payments/global", { key: "g-1", user: "bob" });
  checkEqual(
    'scope: "global": one key space for every caller',
    [globalAda.body, globalBob.body, globalBob.replayed],
    [{ run: 1 }, { run: 1 }, "true"],
  );
  await post("/payments/plain", { key: "p-1", user: "ada" });
  const plain = await post("/payments/plain", { key: "p-1", user: "ada" });
  checkEqual(
    "no @Idempotent(): runs every time, under the global interceptor",
    [plain.body, plain.replayed],
    [{ run: 2 }, null],
  );
  check(
    'scope: "global" warned that anyone with a key gets its answer',
    warned.some((line) => line.includes('scope "global" shares one key space')),
    warned,
  );
  // Each marked route builds its middleware on its first request, and on
  // the memory driver each says it is one process only.
  check(
    "the memory driver warned it is one process only",
    warned.some((line) => line.includes("driver is one process only")),
    warned,
  );
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("Without BunCacheModule: CacheNotReadyError");

const bare = await start(NoCacheModule);
try {
  const response = await bare.adapter.fetch("http://localhost/payments", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": "k",
      "x-user": "ada",
    },
    body: JSON.stringify({ amount: 1 }),
  });
  const body = (await response.json()) as { error: string; message: string };
  checkEqual(
    "the first marked request fails with CacheNotReadyError",
    [response.status, body.error],
    [500, "CacheNotReadyError"],
  );
  check(
    "naming the missing default cache",
    body.message.includes("BunCacheModule.forRoot()"),
    body.message,
  );
  checkEqual("and the handler did not run", bare.payments.count("pay"), 0);
} finally {
  await bare.app.close();
}

/* ------------------------------------------------------------------ */
step("@Idempotent() needs a scope");

let refusal = "";
try {
  Idempotent({} as Parameters<typeof Idempotent>[0]);
} catch (error) {
  refusal = error instanceof TypeError ? error.message : String(error);
}
check(
  "a TypeError at the decorator, naming scope",
  refusal.includes("scope is required"),
  refusal,
);

summary();
