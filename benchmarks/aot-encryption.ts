#!/usr/bin/env bun
/**
 * @bunnery/encryption's work, one scenario per process, for comparing the JIT
 * with a `bun build --compile --aot` executable of the same code, and one
 * checkout with another. `aot-encryption-run.ts` runs it in fresh processes,
 * interleaved; one run by hand:
 *
 * ```bash
 * SCENARIO=enc-small bun aot-encryption.ts
 * bun build --compile --aot aot-encryption.ts --outfile enc-aot && SCENARIO=enc-small ./enc-aot
 * ```
 *
 * The keys come from `ENC_PRIVATE` and `ENC_PUBLIC` (the runner makes a pair
 * for each run and passes it to every process), or are made here when unset,
 * before anything is timed. Prints one JSON line: the median and best ops/s of
 * five windows after a warm-up, the latency's p50 and p99, the resident
 * memory, and a check of the last answer.
 *
 * | Scenario | What one operation is |
 * |---|---|
 * | `sha3` | the encryptor's SHA3-256 of the hybrid exchange's 134-byte input |
 * | `b64-64k` | decoding a 64 KiB message's base64url text (about 88 kB) |
 * | `b64enc-64k` | encoding 64 KiB as base64url |
 * | `enc-small`, `dec-small` | `encrypt()` / `decrypt()` of a 16-byte string |
 * | `enc-64k`, `dec-64k` | the same with 64 KiB of bytes |
 * | `fetch-enc`, `fetch-plain` | `encryptedFetch()` to an `encryptedRoute()`, through `adapter.fetch()` with no socket; the same route unencrypted, for reference |
 * | `served-enc`, `served-plain` | the same over a real `Bun.serve` on port 0 |
 * | `startup` | process start to the first decrypted message (prints that time instead) |
 */
import type { Decryptor } from "../packages/encryption/lib/server/index";
import process from "node:process";
import { BunHttpAdapter } from "../packages/common/lib/index";
import { fromBase64Url, toBase64Url } from "../packages/encryption/lib/bytes";
import {
  createEncryptor,
  encryptedFetch,
} from "../packages/encryption/lib/index";
import { encryptedRoute } from "../packages/encryption/lib/http/index";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "../packages/encryption/lib/server/index";
import { sha3 } from "../packages/encryption/lib/sha3";

/** Every scenario this file runs. */
export const SCENARIOS = [
  "sha3",
  "b64-64k",
  "b64enc-64k",
  "enc-small",
  "dec-small",
  "enc-64k",
  "dec-64k",
  "fetch-enc",
  "fetch-plain",
  "served-enc",
  "served-plain",
] as const;

/** One process's measurement. */
interface Timing {
  /** Median ops/s of the windows. */
  ops: number;
  /** Best window's ops/s. */
  best: number;
  /** Median latency of one operation, in ms. */
  p50: number;
  /** 99th percentile latency, in ms. */
  p99: number;
}

const WARMUP_MS = Number(process.env.WARMUP_MS ?? 2000);
const WINDOW_MS = Number(process.env.WINDOW_MS ?? 600);
const WINDOWS = 5;

/** A 16-byte string, as a card number would be. */
const SMALL = "4242424242424242";
/** 64 KiB of bytes that are not all alike. */
const BIG = new Uint8Array(64 * 1024).map((_, i) => (i * 31 + 7) & 0xff);
const BODY = JSON.stringify({ card: SMALL, amount: 1250, currency: "NGN" });
const EXPECT = '{"ok":true,"amount":1250}';

/** Times `one`: a warm-up, then {@link WINDOWS} windows. */
async function time(one: () => Promise<unknown>): Promise<Timing> {
  const warmEnd = performance.now() + WARMUP_MS;
  while (performance.now() < warmEnd) await one();
  const rates: number[] = [];
  const latencies: number[] = [];
  for (let w = 0; w < WINDOWS; w++) {
    let ops = 0;
    const started = performance.now();
    let now = started;
    while (now < started + WINDOW_MS) {
      await one();
      const after = performance.now();
      latencies.push(after - now);
      now = after;
      ops++;
    }
    rates.push(ops / ((now - started) / 1000));
  }
  rates.sort((a, b) => a - b);
  latencies.sort((a, b) => a - b);
  const at = (q: number): number =>
    latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))];
  return {
    ops: rates[WINDOWS >> 1],
    best: rates[WINDOWS - 1],
    p50: at(0.5),
    p99: at(0.99),
  };
}

/** Prints the result line. */
function emit(scenario: string, fields: object): void {
  console.log(
    JSON.stringify({ scenario, ...fields, rss: process.memoryUsage().rss }),
  );
}

/** The keys from the environment, or a pair made now. */
function keys(): { privateKey: string; publicKey: string } {
  const { ENC_PRIVATE, ENC_PUBLIC } = process.env;
  if (ENC_PRIVATE && ENC_PUBLIC)
    return { privateKey: ENC_PRIVATE, publicKey: ENC_PUBLIC };
  return generateEncryptionKeys({ id: "bench" });
}

/** An app with one route, behind `encryptedRoute()` or not. */
function app(decryptor: Decryptor, encrypted: boolean): BunHttpAdapter {
  const adapter = new BunHttpAdapter();
  if (encrypted) adapter.use("/api", encryptedRoute(decryptor));
  adapter.post("/api/pay", (req, res) => {
    const body = req.body as { amount: number };
    res.json({ ok: true, amount: body.amount });
  });
  return adapter;
}

/** Runs `scenario` and prints its line. */
async function run(scenario: string): Promise<void> {
  const pair = keys();
  const decryptor = createDecryptor({ keys: pair.privateKey });
  const encryptor = createEncryptor({ publicKeys: pair.publicKey });
  if (scenario === "startup") {
    const sealed = await encryptor.encrypt(SMALL, { purpose: "card" });
    const opened = await decryptor.decrypt(sealed, { purpose: "card" });
    const at = performance.now();
    if (opened !== SMALL) throw new Error("startup: wrong value");
    emit(scenario, { firstDecryptMs: at, check: "ok" });
    return;
  }
  if (scenario === "sha3") {
    // The size of the hybrid exchange's input: two secrets, a ciphertext, a
    // public key and the label.
    const input = new Uint8Array(32 * 4 + 6).map((_, i) => i);
    let sink = 0;
    // One awaited promise per operation, as in the scenarios that encrypt.
    // eslint-disable-next-line @typescript-eslint/require-await
    const timing = await time(async () => {
      input[0] = (input[0] + 1) & 0xff;
      sink ^= sha3(input)[0];
    });
    emit(scenario, { ...timing, check: `x${typeof sink}` });
    return;
  }
  if (scenario === "b64-64k") {
    const text = toBase64Url(BIG);
    let length = 0;
    // One awaited promise per operation, as in the scenarios that encrypt.
    // eslint-disable-next-line @typescript-eslint/require-await
    const timing = await time(async () => {
      length = fromBase64Url(text)?.length ?? -1;
    });
    emit(scenario, { ...timing, check: `n${length}` });
    return;
  }
  if (scenario === "b64enc-64k") {
    let length = 0;
    // One awaited promise per operation, as in the scenarios that encrypt.
    // eslint-disable-next-line @typescript-eslint/require-await
    const timing = await time(async () => {
      length = toBase64Url(BIG).length;
    });
    emit(scenario, { ...timing, check: `n${length}` });
    return;
  }
  if (scenario === "enc-small" || scenario === "enc-64k") {
    const value = scenario === "enc-small" ? SMALL : BIG;
    let length = 0;
    const timing = await time(async () => {
      length = (await encryptor.encrypt(value, { purpose: "card" })).length;
    });
    emit(scenario, { ...timing, check: `len${length}` });
    return;
  }
  if (scenario === "dec-small" || scenario === "dec-64k") {
    const value = scenario === "dec-small" ? SMALL : BIG;
    const sealed = await encryptor.encrypt(value, { purpose: "card" });
    let out: unknown;
    const timing = await time(async () => {
      out = await decryptor.decrypt(sealed, { purpose: "card" });
    });
    const check =
      typeof out === "string"
        ? `str${out.length}`
        : out instanceof Uint8Array
          ? `bytes${out.length}:${out[1000]}`
          : "bad";
    emit(scenario, { ...timing, check });
    return;
  }
  if (scenario.startsWith("fetch-") || scenario.startsWith("served-")) {
    const encrypted = scenario.endsWith("-enc");
    const adapter = app(decryptor, encrypted);
    let base = "http://shop.test";
    let send = async (request: Request): Promise<Response> =>
      adapter.fetch(request);
    if (scenario.startsWith("served-")) {
      await adapter.listen(0);
      base = `http://127.0.0.1:${adapter.listeningPort}`;
      send = async (request) => fetch(request);
    }
    const url = `${base}/api/pay`;
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: BODY,
    };
    const secure = encryptedFetch(encryptor, { fetch: send });
    let last = "";
    const one = async (): Promise<void> => {
      const response = encrypted
        ? await secure(url, init)
        : await send(new Request(url, init));
      last = await response.text();
    };
    await one();
    if (last !== EXPECT) throw new Error(`${scenario}: got ${last}`);
    const timing = await time(one);
    emit(scenario, { ...timing, check: last === EXPECT ? "ok" : "bad" });
    if (scenario.startsWith("served-")) await adapter.close();
    return;
  }
  throw new Error(`unknown SCENARIO ${scenario}`);
}

if (import.meta.main) {
  await run(process.env.SCENARIO ?? "enc-small");
  process.exit(0);
}
