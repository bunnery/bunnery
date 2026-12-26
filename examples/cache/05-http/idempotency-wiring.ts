/**
 * `idempotency()` in an app: where it goes beside validation and
 * `encryptedRoute()`, what a generated OpenAPI document says about it, which
 * drivers it takes, and one key across two processes. Each step is asserted.
 *
 * ```bash
 * bun 05-http/idempotency-wiring.ts
 * ```
 *
 * - **Validation after it:** a `400` is kept like any 4xx, so a retry with
 *   the same key and body is that `400` replayed, not a second validation.
 *   The app answers its errors with an error handler of its own, as JSON.
 * - **`encryptedRoute()` first:** it fingerprints the plaintext, and a
 *   replay is sealed afresh for the retry's own keys. Mounted before it, it
 *   sees ciphertext that differs on every retry, so a retry is `422`.
 * - **OpenAPI:** `generateOpenApi()` gives a covered operation the key's
 *   header, its `400`, `409` and `422` problems, and `x-bunnery-idempotency`.
 * - **Drivers:** one that cannot lock (Cloudflare KV, `redundant()` with
 *   `counters: "refuse"`) is a `ConfigError`; the memory driver warns that it
 *   is one process only, outside tests.
 * - **Two processes, one SQLite file:** a duplicate reaching the other
 *   process while the first runs is `409`; when the holder dies, its claim
 *   lapses after `lockTtl` and the retry runs.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import {
  cloudflareKvDriver,
  createCache,
  memoryDriver,
  redundant,
  sqliteDriver,
} from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, noopLogger, validate } from "@bunnery/common";
import { generateRoutes } from "@bunnery/client/codegen";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { z } from "zod";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("idempotency() in an app");

// The examples run outside tests, so the memory driver's warning is on:
// keep it for the driver step, and out of the output.
const warnings: string[] = [];
const warn = console.warn;
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
};

/** A cache on the memory driver, for one process. */
const memoryCache = () =>
  createCache({ driver: memoryDriver(), sweepInterval: 0 });

/** What a payment must be. */
const Payment = z.object({ amount: z.number().int().positive() });

/** The problem `code` of an answer, or its status when it has none. */
const codeOf = async (response: Response) =>
  ((await response.clone().json()) as { code?: string }).code ??
  String(response.status);

/* ------------------------------------------------------------------ */
step("Validation after idempotency(): a 400 is kept, then replayed");

let validated = 0;
const shop = new BunHttpAdapter(0, { logger: noopLogger });
shop.post(
  "/pay",
  idempotency(memoryCache(), { scope: () => "ada" }),
  (_req, _res, next) => {
    validated += 1;
    next();
  },
  validate({ body: Payment }),
  (req, res) => {
    res.status(201).json({ paid: req.body.amount });
  },
);
// The app answers its errors as JSON, a validation error included.
shop.use(((err, _req, res, _next) => {
  const error = err instanceof Error ? err : new Error(String(err));
  const status = (err as { status?: number }).status ?? 500;
  res.status(status).json({ error: error.name, message: error.message });
}) satisfies RouterErrorMiddlewareHandler);
const pay = (key: string, body: unknown) =>
  shop.fetch("/pay", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(body),
  });
const refused = await pay("pay-1", { amount: -5 });
checkEqual("an invalid body: 400", refused.status, 400);
// The answer is kept as it finishes: read it, and give the write a moment.
await refused.text();
await Bun.sleep(10);
const refusedAgain = await pay("pay-1", { amount: -5 });
checkEqual(
  "the retry: the same 400, replayed",
  [refusedAgain.status, refusedAgain.headers.get("idempotent-replayed")],
  [400, "true"],
);
checkEqual("validation ran once", validated, 1);
checkEqual(
  "a different body under that key: 422",
  await codeOf(await pay("pay-1", { amount: 5 })),
  "idempotency-key-reused",
);

/* ------------------------------------------------------------------ */
step("With encryptedRoute(): after it, the plaintext; before it, a 422");

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const sealedFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

/** An app with `encryptedRoute()` and `idempotency()` in `order`, listening on port 0. */
async function sealedShop(order: "encryption-first" | "idempotency-first") {
  let runs = 0;
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  const once = idempotency(memoryCache(), { scope: () => "ada" });
  const sealed = encryptedRoute(decryptor);
  if (order === "encryption-first") app.use("/pay", sealed, once);
  else app.use("/pay", once, sealed);
  app.post("/pay", (req, res) => {
    runs += 1;
    res
      .status(201)
      .json({ paid: (req.body as { amount: number }).amount, run: runs });
  });
  const server = await app.listen(0, "127.0.0.1");
  const send = async (key: string) => {
    const answer = await sealedFetch(`http://127.0.0.1:${server.port}/pay`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ amount: 5 }),
    });
    return {
      status: answer.status,
      encrypted: answer.encrypted,
      replayed: answer.headers.get("idempotent-replayed"),
      body: (await answer.json()) as Record<string, unknown>,
    };
  };
  return { app, send, runs: () => runs };
}

const after = await sealedShop("encryption-first");
try {
  const first = await after.send("sealed-1");
  const retry = await after.send("sealed-1");
  checkEqual(
    "the first: 201, encrypted",
    [first.status, first.encrypted],
    [201, true],
  );
  checkEqual(
    "the retry, encrypted afresh: the same answer, replayed",
    [retry.status, retry.encrypted, retry.replayed, retry.body],
    [201, true, "true", first.body],
  );
  checkEqual("the payment ran once", after.runs(), 1);
} finally {
  await after.app.close();
}

const before = await sealedShop("idempotency-first");
try {
  await before.send("sealed-2");
  const retry = await before.send("sealed-2");
  checkEqual(
    "idempotency() before encryptedRoute(): the retry's ciphertext differs, 422",
    [retry.status, retry.body.code],
    [422, "idempotency-key-reused"],
  );
} finally {
  await before.app.close();
}

/* ------------------------------------------------------------------ */
step("In a generated OpenAPI document");

const documented = new BunHttpAdapter(0, { logger: noopLogger });
documented.post(
  "/orders",
  idempotency(memoryCache(), { scope: () => "ada", required: true }),
  (_req, res) => {
    res.status(201).json({});
  },
);
documented.get("/orders", (_req, res) => {
  res.json([]);
});
const { document } = generateOpenApi(documented, {
  title: "Shop",
  version: "1",
});
const paths = document.paths as Record<
  string,
  Record<
    string,
    {
      parameters?: { name: string; in: string; required?: boolean }[];
      responses: Record<string, unknown>;
      "x-bunnery-idempotency"?: unknown;
    }
  >
>;
const post = paths["/orders"].post;
const keyHeader = post.parameters?.find(
  (each) => each.name === "Idempotency-Key",
);
checkEqual(
  "the POST takes the key's header, required",
  [keyHeader?.in, keyHeader?.required],
  ["header", true],
);
check(
  "with its 400, 409 and 422 problems",
  ["400", "409", "422"].every((status) => status in post.responses),
  Object.keys(post.responses),
);
check(
  "and x-bunnery-idempotency, for the typed client's manifest",
  post["x-bunnery-idempotency"] !== undefined,
  post["x-bunnery-idempotency"],
);
checkEqual(
  "the GET it does not cover is documented as it was",
  paths["/orders"].get["x-bunnery-idempotency"],
  undefined,
);
// `bun-client generate` reads the mark into the manifest it writes, which is
// how the typed client knows to send a key on that route alone.
const generated = generateRoutes(document).code;
const markedLine = generated
  .split("\n")
  .find((line) => line.includes("idempotency: {"));
checkEqual(
  "bun-client generate writes it into the manifest: header and required",
  markedLine?.trim(),
  'idempotency: { header: "Idempotency-Key", required: true },',
);

/* ------------------------------------------------------------------ */
step("Drivers: one that cannot lock is refused; memory warns");

await checkRejects(
  "Cloudflare KV: a ConfigError",
  () =>
    idempotency(
      createCache({
        driver: cloudflareKvDriver({
          endpoint: "https://kv.example.com",
          apiToken: "kv-token-placeholder",
          namespaceId: "shop",
        }),
        sweepInterval: 0,
      }),
      { scope: () => "ada" },
    ),
  { name: "ConfigError", message: /cannot lock/ },
);
await checkRejects(
  'redundant() with counters: "refuse": a ConfigError',
  () =>
    idempotency(
      createCache({
        driver: redundant([memoryDriver(), memoryDriver()], {
          counters: "refuse",
        }),
        sweepInterval: 0,
      }),
      { scope: () => "ada" },
    ),
  { name: "ConfigError", message: /cannot lock/ },
);
check(
  "the memory driver warned it is one process only",
  warnings.some((line) => line.includes("driver is one process only")),
  warnings,
);
console.warn = warn;

/* ------------------------------------------------------------------ */
step("Two processes on one SQLite file");

const dir = mkdtempSync(join(tmpdir(), "bunnery-idempotency-"));
const file = join(dir, "cache.sqlite");
let mine = 0;
const here = new BunHttpAdapter(0, { logger: noopLogger });
here.post(
  "/pay",
  idempotency(
    createCache({ driver: sqliteDriver({ path: file }), sweepInterval: 0 }),
    { scope: () => "ada", lockTtl: 600 },
  ),
  (_req, res) => {
    mine += 1;
    res.status(201).json({ paid: true });
  },
);
const holder = Bun.spawn(
  [
    process.execPath,
    join(import.meta.dir, "helpers/idempotency-holder.ts"),
    file,
  ],
  { stdout: "pipe", stderr: "inherit" },
);
try {
  const reader = holder.stdout.getReader();
  let line = "";
  while (!line.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    line += new TextDecoder().decode(value);
  }
  const port = Number(/port (\d+)/.exec(line)?.[1]);
  const init = {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "two-1" },
    body: JSON.stringify({ amount: 5 }),
  };
  /** `POST /pay` to this process. */
  const payHere = () => here.fetch("/pay", init);
  // To the other process: it never answers, and its death ends the request.
  void fetch(`http://127.0.0.1:${port}/pay`, init).catch(() => undefined);
  await Bun.sleep(300);
  const duplicate = await payHere();
  checkEqual(
    "while the other process runs it: 409 idempotency-key-in-flight",
    [duplicate.status, await codeOf(duplicate)],
    [409, "idempotency-key-in-flight"],
  );
  checkEqual("nothing ran here", mine, 0);

  holder.kill("SIGKILL");
  await holder.exited;
  await Bun.sleep(900);
  const retry = await payHere();
  checkEqual(
    "its holder killed, the claim lapses after lockTtl: the retry runs",
    [retry.status, mine],
    [201, 1],
  );
} finally {
  holder.kill("SIGKILL");
  await here.close();
  rmSync(dir, { recursive: true, force: true });
}

summary();
