/**
 * The cache lab's idempotency item (`/playground/cache/idempotency`):
 * @bunnery/cache's `idempotency()` in front of a payment that takes 400 ms,
 * over HTTP and over a GraphQL mutation, with @bunnery/client sending the
 * keys.
 *
 * - **`POST /playground/cache/idempotency/pay`** (`{ amount }`, a key
 *   required) charges once per key: a repeat replays the first answer
 *   (`Idempotent-Replayed: true`), the same key with another amount is a
 *   422, a duplicate while the first runs a 409, and no key a 400. The
 *   caller's key space is the `x-playground-account` header (`acct-1`
 *   without one), so the same key from two accounts is two payments.
 * - **`POST /playground/cache/idempotency/graphql`** is the same middleware
 *   in front of a hand-written GraphQL endpoint with one operation,
 *   `mutation Pay($amount: Int!)`.
 * - **Scenarios** (`POST /playground/cache/idempotency/scenario/<name>`)
 *   run a case end to end on the server and answer each attempt:
 *   `replay`, `reused`, `concurrent`, `missing`, `accounts`, `lost-http`
 *   (@bunnery/client's keyed `POST`, its first answer lost on the way back
 *   and recovered by the retry) and `lost-graphql` (the same for a GraphQL
 *   mutation given an `idempotencyKey`).
 * - **`GET /playground/cache/idempotency/state`**: the charges made, newest
 *   first.
 *
 * The records live in a cache of its own, on a SQLite file of this
 * process's own (`playground/.data/idempotency-<pid>.sqlite`, a driver that
 * locks across processes, as `idempotency()` wants), removed when the
 * playground stops; the lab's driver switch does not touch it.
 */
import type { BunHttpAdapter, BunRequest } from "@bunnery/common";
import type { TypedString } from "@bunnery/client/graphql";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { createClient } from "@bunnery/client";
import { createGraphQLClient } from "@bunnery/client/graphql";

/** How long a payment takes, in ms: long enough to send a duplicate while it runs. */
const PAY_MS = 400;

/** The account a request names none of. */
const DEFAULT_ACCOUNT = "acct-1";

/** The largest amount the demo charges. */
const MAX_AMOUNT = 1_000_000;

/** The charges kept for the page. */
const MAX_CHARGES = 50;

/** The scenarios the page offers. */
export const IDEMPOTENCY_SCENARIOS = [
  "replay",
  "reused",
  "concurrent",
  "missing",
  "accounts",
  "lost-http",
  "lost-graphql",
] as const;

/** One of {@link IDEMPOTENCY_SCENARIOS}. */
export type IdempotencyScenario = (typeof IDEMPOTENCY_SCENARIOS)[number];

/** `mutation Pay`: charges `amount`, typed by hand as gql.tada or graphql-codegen would. */
const PayMutation =
  "mutation Pay($amount: Int!) { pay(amount: $amount) { charge amount } }" as TypedString<
    { pay: { charge: number; amount: number } },
    { amount: number }
  >;

/** The route @bunnery/client calls in the `lost-http` scenario, typed by hand. */
interface PayRoutes {
  "POST /playground/cache/idempotency/pay": {
    body: { amount: number };
    responses: { 201: Charge };
  };
}

/** One charge the handler made. */
export interface Charge {
  /** The charge's number, from 1. */
  charge: number;
  /** The amount. */
  amount: number;
  /** The account (the key space). */
  account: string;
  /** The key it ran under. */
  key: string;
  /** Which endpoint ran it. */
  via: "http" | "graphql";
  /** When it ran, ISO 8601. */
  at: string;
}

/** One attempt a scenario made, as it answered. */
export interface Attempt {
  /** What was sent. */
  sent: string;
  /** The status. */
  status: number;
  /** Whether the answer was a replay (`Idempotent-Replayed: true`). */
  replayed: boolean;
  /** The problem's `code`, for a refusal. */
  code?: string;
  /** The body. */
  body: unknown;
}

/** What a scenario answers. */
export interface ScenarioView {
  /** The scenario. */
  scenario: IdempotencyScenario;
  /** What it shows, in a sentence. */
  shows: string;
  /** Each attempt, in order. */
  attempts: Attempt[];
  /** How many charges the scenario made: the handler's runs. */
  charged: number;
}

/** What the lab owns, for its shutdown. */
export interface IdempotencyDemo {
  /** Closes the cache and removes its SQLite file. */
  stop: () => Promise<void>;
}

/** Reads an answer into an {@link Attempt}. */
async function attemptOf(sent: string, response: Response): Promise<Attempt> {
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: kept as text.
  }
  const code = (body as { code?: unknown } | null)?.code;
  return {
    sent,
    status: response.status,
    replayed: response.headers.get("idempotent-replayed") === "true",
    ...(typeof code === "string" ? { code } : {}),
    body,
  };
}

/** A @bunnery/client result as an {@link Attempt}: the client has read the body. */
function clientAttempt(
  sent: string,
  result: {
    status: number;
    response: Response;
    data?: unknown;
    error?: unknown;
  },
): Attempt {
  return {
    sent,
    status: result.status,
    replayed: result.response.headers.get("idempotent-replayed") === "true",
    body: result.data ?? result.error,
  };
}

/** The request's account: the caller's key space. */
const accountOf = (req: BunRequest): string =>
  req.headersObj.get("x-playground-account") ?? DEFAULT_ACCOUNT;

/** Mounts the item's routes under `${base}/idempotency`. */
export function mountIdempotencyDemo(
  app: BunHttpAdapter,
  base: string,
): IdempotencyDemo {
  const root = `${base}/idempotency`;
  const dir = join(import.meta.dir, ".data");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `idempotency-${process.pid}.sqlite`);
  const cache = createCache({
    driver: sqliteDriver({ path, prefix: "idempotency_" }),
    namespace: "playground-idempotency",
    sweepInterval: 0,
  });
  const once = idempotency(cache, {
    scope: accountOf,
    required: true,
    ttl: 10 * 60_000,
  });
  const charges: Charge[] = [];
  let made = 0;

  /** Runs a payment: the slow part a retry must not repeat. */
  const charge = async (
    req: BunRequest,
    amount: number,
    via: Charge["via"],
  ): Promise<Charge> => {
    await Bun.sleep(PAY_MS);
    made++;
    const record: Charge = {
      charge: made,
      amount,
      account: accountOf(req),
      key: req.headersObj.get("idempotency-key") ?? "",
      via,
      at: new Date().toISOString(),
    };
    charges.unshift(record);
    charges.length = Math.min(charges.length, MAX_CHARGES);
    return record;
  };

  /** Whether `value` is an amount the demo charges. */
  const isAmount = (value: unknown): value is number =>
    Number.isInteger(value) &&
    (value as number) > 0 &&
    (value as number) <= MAX_AMOUNT;

  app
    .post(`${root}/pay`, once, async (req, res) => {
      const amount = (req.body as { amount?: unknown } | undefined)?.amount;
      if (!isAmount(amount)) {
        res.status(400).json({
          error: `amount must be a whole number from 1 to ${MAX_AMOUNT}`,
        });
        return;
      }
      res.status(201).json(await charge(req, amount, "http"));
    })
    .describe({ hidden: true });

  app
    .post(`${root}/graphql`, once, async (req, res) => {
      const request = req.body as
        | { operationName?: string; variables?: { amount?: unknown } }
        | undefined;
      const amount = request?.variables?.amount;
      res.type("application/graphql-response+json");
      if (request?.operationName !== "Pay" || !isAmount(amount)) {
        res.status(400).send(
          JSON.stringify({
            errors: [
              {
                message: `this endpoint runs mutation Pay($amount: Int!), with an amount from 1 to ${MAX_AMOUNT}`,
              },
            ],
          }),
        );
        return;
      }
      const made = await charge(req, amount, "graphql");
      res.send(
        JSON.stringify({
          data: { pay: { charge: made.charge, amount: made.amount } },
        }),
      );
    })
    .describe({ hidden: true });

  app
    .get(`${root}/state`, (_req, res) => {
      res.json({ charges, made });
    })
    .describe({ hidden: true });

  /** A request to `/pay` through the adapter, with no socket. */
  const pay = (
    key: string | undefined,
    amount: number,
    account?: string,
  ): Promise<Response> =>
    app.fetch(`${root}/pay`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key === undefined ? {} : { "idempotency-key": key }),
        ...(account === undefined ? {} : { "x-playground-account": account }),
      },
      body: JSON.stringify({ amount }),
    });

  /**
   * A fetch for @bunnery/client over the adapter that loses the first
   * answer on the way back: the server has run, the client sees a network
   * failure and retries.
   */
  const losingFirst = (sent: string[], attempts: Attempt[]) => {
    let n = 0;
    return async (request: Request): Promise<Response> => {
      n++;
      sent.push(request.headers.get("idempotency-key") ?? "(none)");
      const response = await app.fetch(request);
      if (n === 1) {
        await response.arrayBuffer();
        attempts.push({
          sent: `attempt 1, key ${sent[0]}`,
          status: response.status,
          replayed: false,
          body: "(the answer is lost on the way back: the client sees a network failure)",
        });
        throw new TypeError("fetch failed");
      }
      return response;
    };
  };

  /** The scenarios, by name. */
  const scenarios: Record<
    IdempotencyScenario,
    () => Promise<Omit<ScenarioView, "scenario" | "charged">>
  > = {
    replay: async () => {
      const key = `pay-${crypto.randomUUID()}`;
      return {
        shows: "the same key twice: one charge, the second answer replayed",
        attempts: [
          await attemptOf(`key ${key}, amount 100`, await pay(key, 100)),
          await attemptOf(`key ${key}, amount 100`, await pay(key, 100)),
        ],
      };
    },
    reused: async () => {
      const key = `pay-${crypto.randomUUID()}`;
      return {
        shows: "the same key for another request: 422, nothing charged twice",
        attempts: [
          await attemptOf(`key ${key}, amount 100`, await pay(key, 100)),
          await attemptOf(`key ${key}, amount 250`, await pay(key, 250)),
        ],
      };
    },
    concurrent: async () => {
      const key = `pay-${crypto.randomUUID()}`;
      const first = pay(key, 100);
      await Bun.sleep(50);
      const second = await attemptOf(
        `key ${key}, amount 100, while the first runs`,
        await pay(key, 100),
      );
      return {
        shows:
          "a duplicate while the first still runs: 409 with Retry-After, then the first's 201",
        attempts: [
          second,
          await attemptOf(`key ${key}, amount 100 (the first)`, await first),
        ],
      };
    },
    missing: async () => ({
      shows: "no key on a route that requires one: 400, nothing charged",
      attempts: [
        await attemptOf("no key, amount 100", await pay(undefined, 100)),
      ],
    }),
    accounts: async () => {
      const key = `pay-${crypto.randomUUID()}`;
      return {
        shows:
          "one key from two accounts: two key spaces, two charges, no replay across them",
        attempts: [
          await attemptOf(`acct-1, key ${key}`, await pay(key, 100, "acct-1")),
          await attemptOf(`acct-2, key ${key}`, await pay(key, 100, "acct-2")),
        ],
      };
    },
    "lost-http": async () => {
      const sent: string[] = [];
      const attempts: Attempt[] = [];
      const api = createClient<PayRoutes>({
        baseUrl: "http://playground.local",
        fetch: losingFirst(sent, attempts),
        retry: { attempts: 2, baseMs: 10, jitter: 0 },
      });
      const result = await api.post("/playground/cache/idempotency/pay", {
        body: { amount: 100 },
        idempotencyKey: `order-${crypto.randomUUID()}`,
      });
      attempts.push(
        clientAttempt(`attempt 2 (the retry), key ${sent[1]}`, result),
      );
      return {
        shows:
          "@bunnery/client's keyed POST: the first answer is lost, the retry sends the same key and gets the first run's answer",
        attempts,
      };
    },
    "lost-graphql": async () => {
      const sent: string[] = [];
      const attempts: Attempt[] = [];
      const gh = createGraphQLClient({
        client: createClient({
          baseUrl: "http://playground.local",
          fetch: losingFirst(sent, attempts),
          retry: { attempts: 2, baseMs: 10, jitter: 0 },
        }),
        url: `${root}/graphql`,
      });
      const result = await gh.mutate(
        PayMutation,
        { amount: 100 },
        { idempotencyKey: `order-${crypto.randomUUID()}` },
      );
      attempts.push(
        clientAttempt(`attempt 2 (the retry), key ${sent[1]}`, result),
      );
      return {
        shows:
          "a GraphQL mutation given an idempotencyKey: retried like a keyed POST, charged once",
        attempts,
      };
    },
  };

  app
    .post(`${root}/scenario/:name`, async (req, res) => {
      const name = req.params.name as IdempotencyScenario;
      if (!IDEMPOTENCY_SCENARIOS.includes(name)) {
        res.status(404).json({
          error: `no scenario ${JSON.stringify(name)}; one of ${IDEMPOTENCY_SCENARIOS.join(", ")}`,
        });
        return;
      }
      const before = made;
      const view = await scenarios[name]();
      res.json({
        scenario: name,
        ...view,
        charged: made - before,
      } satisfies ScenarioView);
    })
    .describe({ hidden: true });

  return {
    stop: async () => {
      await cache.close();
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(`${path}${suffix}`, { force: true });
    },
  };
}
