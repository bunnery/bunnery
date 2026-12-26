/**
 * Idempotency keys on GraphQL mutations: which calls send one, which are
 * retried, and in which header. Each behaviour is asserted against a small
 * GraphQL endpoint that answers each attempt as it is told to.
 *
 * ```bash
 * bun 14-typed-client/graphql-idempotency.ts
 * ```
 *
 * - **A mutation with `idempotencyKey`** sends it in `Idempotency-Key` on
 *   every attempt, and is retried as a keyed `POST` is: on a `503` under the
 *   retry settings, and on a `409` whose problem `code` is
 *   `idempotency-key-in-flight`; never on a `422` (the key was reused).
 * - **A mutation without one is never retried**, even with
 *   `idempotency: "all-unsafe"`, which sends a key on every GraphQL `POST`
 *   but leaves the retry to a call's own key.
 * - **The manifest names the header**: `"POST /graphql"`'s `idempotency`
 *   entry, which `bun-client generate` writes from the server's document,
 *   puts the key in its header instead.
 * - Give a mutation a key only when the server honours it: one that ignores
 *   the key runs a retried mutation again.
 */
import type { TypedString } from "@bunnery/client/graphql";
import { createClient } from "@bunnery/client";
import { createGraphQLClient } from "@bunnery/client/graphql";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Idempotency keys on GraphQL mutations");

const Charge =
  `mutation Charge($order: ID!) { charge(order: $order) { id } }` as TypedString<
    { charge: { id: string } },
    { order: string }
  >;

/** One attempt as the endpoint saw it: the header the key came in, and the key. */
interface Attempt {
  /** `Idempotency-Key`'s value, or null. */
  key: string | null;
  /** `x-charge-key`'s value, or null. */
  manifestKey: string | null;
}
/** Every attempt, in order. */
const attempts: Attempt[] = [];
/** What the next attempts answer, in order; then 200. */
const script: number[] = [];

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.post("/graphql", (req, res) => {
  attempts.push({
    key: req.get("idempotency-key"),
    manifestKey: req.get("x-charge-key"),
  });
  const status = script.shift() ?? 200;
  if (status === 409)
    res
      .status(409)
      .set("retry-after", "0")
      .type("application/problem+json")
      .send(
        JSON.stringify({
          title: "The first request with this key is still running",
          status: 409,
          code: "idempotency-key-in-flight",
        }),
      );
  else if (status === 422)
    res
      .status(422)
      .type("application/problem+json")
      .send(
        JSON.stringify({
          title: "The key was used with another request",
          status: 422,
          code: "idempotency-key-reused",
        }),
      );
  else if (status !== 200) res.status(status).send("try again");
  else {
    const { variables } = req.body as { variables: { order: string } };
    res.json({ data: { charge: { id: `ch_${variables.order}` } } });
  }
});
const server = await app.listen(0);
const baseUrl = `http://127.0.0.1:${server.port}`;

/** A GraphQL client over a client made with `options`. */
const graphql = (
  options: Omit<Parameters<typeof createClient>[0], "baseUrl">,
) =>
  createGraphQLClient({
    client: createClient({
      baseUrl,
      retry: { attempts: 3, baseMs: 1, maxMs: 5 },
      ...options,
    }),
    url: "/graphql",
  });

/** Runs `call` with the endpoint answering `statuses` first: its result and the attempts. */
async function run<T>(statuses: number[], call: () => Promise<T>) {
  attempts.length = 0;
  script.splice(0, script.length, ...statuses);
  const result = await call();
  return { result, attempts: [...attempts] };
}

try {
  const gh = graphql({});

  /* ---------------------------------------------------------------- */
  step("A mutation with idempotencyKey: retried, the same key each time");

  const keyed = await run([503], () =>
    gh.mutate(Charge, { order: "o-1" }, { idempotencyKey: "charge-o-1" }),
  );
  show("attempts", keyed.attempts);
  checkEqual(
    "a 503, then the answer: two attempts with the call's own key",
    keyed.attempts.map((attempt) => attempt.key),
    ["charge-o-1", "charge-o-1"],
  );
  check(
    "and the mutation's data",
    keyed.result.ok && keyed.result.data?.charge.id === "ch_o-1",
    keyed.result,
  );

  const inFlight = await run([409], () =>
    gh.mutate(Charge, { order: "o-2" }, { idempotencyKey: "charge-o-2" }),
  );
  checkEqual(
    "a 409 idempotency-key-in-flight is waited for and tried again",
    [inFlight.attempts.length, inFlight.result.ok],
    [2, true],
  );

  const reused = await run([422], () =>
    gh.mutate(Charge, { order: "o-3" }, { idempotencyKey: "charge-o-2" }),
  );
  checkEqual(
    "a 422 (the key reused) is never retried",
    [reused.attempts.length, reused.result.status],
    [1, 422],
  );

  /* ---------------------------------------------------------------- */
  step("A mutation without a key: never retried");

  const bare = await run([503], () => gh.mutate(Charge, { order: "o-4" }));
  checkEqual(
    "one attempt, no key, the 503 answered",
    [bare.attempts.length, bare.attempts[0]?.key, bare.result.status],
    [1, null, 503],
  );

  /* ---------------------------------------------------------------- */
  step('idempotency: "all-unsafe": a key on every POST, still no retry');

  const unsafe = graphql({ idempotency: "all-unsafe" });
  const sent = await run([503], () => unsafe.mutate(Charge, { order: "o-5" }));
  show("attempts", sent.attempts);
  check(
    "a key was sent",
    typeof sent.attempts[0]?.key === "string" &&
      sent.attempts[0].key.length > 0,
    sent.attempts,
  );
  checkEqual(
    "and the mutation was not retried: only a call's own key makes it retryable",
    sent.attempts.length,
    1,
  );

  /* ---------------------------------------------------------------- */
  step("The manifest names the header");

  const named = graphql({
    manifest: {
      "POST /graphql": {
        idempotency: { header: "x-charge-key", required: true },
      },
    },
  });
  const inHeader = await run([503], () =>
    named.mutate(Charge, { order: "o-6" }, { idempotencyKey: "charge-o-6" }),
  );
  checkEqual(
    "the key in x-charge-key on both attempts, not in Idempotency-Key",
    inHeader.attempts,
    [
      { key: null, manifestKey: "charge-o-6" },
      { key: null, manifestKey: "charge-o-6" },
    ],
  );
} finally {
  await app.close();
}

summary();
