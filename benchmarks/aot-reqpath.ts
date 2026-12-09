#!/usr/bin/env bun
/**
 * @bunnery/common's request path without a socket, for comparing the JIT with
 * a `bun build --compile --aot` executable of the same code: the wrk
 * benchmark's @bunnery/common app (`scenarios/targets/bun-common.ts`), each request
 * sent through `adapter.fetch()`, which runs the production
 * `handleNativeRequest`, and its body read.
 *
 * ```bash
 * SCENARIO=json bun aot-reqpath.ts
 * bun build --compile --aot aot-reqpath.ts --outfile reqpath && SCENARIO=json ./reqpath
 * ```
 *
 * Prints `ops/s <median> best <best>` over five 500 ms windows after a 1 s
 * warm-up. `SCENARIO` is one of the wrk scenarios: static, param,
 * routes-1000, middleware, json, validated.
 */
import process from "node:process";
import { BunHttpAdapter, validate } from "../packages/common/lib/index";
import { BENCH_PARSE_BODY } from "./scenarios/parse-body";
import {
  registerExpressStyle,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "./scenarios/shared";
import type { ExpressStyle } from "./scenarios/shared";

/** One scenario: the request to build, and the body the answer must have. */
interface Scenario {
  /** Method and path, as `"GET /static"`. */
  method: string;
  /** Path and query. */
  path: string;
  /** A JSON body, for POST. */
  body: string | undefined;
  /** The answer's expected body. */
  expect: string;
}

const SCENARIOS: Record<string, Scenario> = {
  static: { method: "GET", path: "/static", body: undefined, expect: "ok" },
  param: { method: "GET", path: "/user/42", body: undefined, expect: "42" },
  "routes-1000": {
    method: "GET",
    path: "/r999/7",
    body: undefined,
    expect: "r999:7",
  },
  middleware: {
    method: "GET",
    path: "/mw/hit",
    body: undefined,
    expect: "mw:3",
  },
  json: {
    method: "POST",
    path: "/json",
    body: '{"n":7}',
    expect: '{"ok":true,"n":7}',
  },
  validated: {
    method: "POST",
    path: "/validated/42?limit=10",
    body: '{"name":"ada","age":36}',
    expect: '{"id":"42","limit":10,"name":"ada","age":36}',
  },
};

const name = process.env.SCENARIO ?? "static";
const scenario = SCENARIOS[name];
if (scenario === undefined) {
  throw new Error(`unknown SCENARIO ${name}`);
}

const adapter = new BunHttpAdapter(0, {
  request: { retainBuffer: false, parseBody: BENCH_PARSE_BODY },
});
registerExpressStyle(adapter as unknown as ExpressStyle);
adapter.post(
  "/validated/:id",
  validate(
    { body: ValidatedBody, query: ValidatedQuery },
    { onFailure: "respond" },
  ),
  (req, res) => {
    res.json(validatedReply(req.params.id, req.query, req.body));
  },
);

const url = `http://localhost${scenario.path}`;
const headers: Record<string, string> =
  scenario.body === undefined ? {} : { "content-type": "application/json" };

async function one(): Promise<string> {
  const response = await adapter.fetch(
    new Request(url, {
      method: scenario.method,
      headers,
      body: scenario.body,
    }),
  );
  return response.text();
}

const first = await one();
if (first !== scenario.expect) {
  throw new Error(`${name}: expected ${scenario.expect}, got ${first}`);
}

async function window(ms: number): Promise<number> {
  let ops = 0;
  const started = performance.now();
  const end = started + ms;
  let now = started;
  while (now < end) {
    for (let i = 0; i < 100; i++) {
      await one();
    }
    ops += 100;
    now = performance.now();
  }
  return ops / ((now - started) / 1000);
}

await window(Number(process.env.WARMUP_MS ?? 1000));
const rates: number[] = [];
for (let w = 0; w < 5; w++) {
  rates.push(await window(Number(process.env.WINDOW_MS ?? 500)));
}
rates.sort((a, b) => a - b);
console.log(`ops/s ${Math.round(rates[2])} best ${Math.round(rates[4])}`);
