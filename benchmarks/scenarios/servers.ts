/**
 * One scenario server per process, for `../wrk.ts`: `bun servers.ts <target>`
 * (or the target's own entry, `bun targets/<target>.ts`, which is what
 * `wrk.ts` runs) binds port 0, registers the shared route set and prints
 * `READY <port>`, so the load tool never shares an event loop (or a core)
 * with the server. Each target is its own module importing only its own
 * framework, so `bun --aot` and `bun build --compile --aot` check and compile
 * one framework per program.
 *
 * The route set every target registers identically:
 *
 *   GET  /static          -> "ok"
 *   GET  /user/:id        -> the id
 *   GET  /assets/*        -> "ok", a wildcard route (/assets/css/site/app.css)
 *   GET  /mw/hit          -> "mw:3", behind three `/mw` middleware that each
 *                            bump a counter on the request
 *   POST /json            -> {"ok":true,"n":<body.n>}
 *   GET  /async           -> "ok", from a handler that awaits once first
 *   GET  /headers         -> "ok" with Content-Type, Access-Control-Allow-Origin
 *                            and Vary set
 *   GET  /r<i>/:id        -> "r<i>:<id>" for i in 0..ROUTES-1 (ROUTES env,
 *                            default 1000): the lookup-cost set
 *   POST /validated/:id?limit=<n>
 *                         -> {"id","limit","name","age"}: the JSON body
 *                            ({name: 1-64 chars, age: integer 0-150}) and the
 *                            query (limit: integer 1-100, coerced) checked by
 *                            the framework's own validation (`shared.ts`), a
 *                            failure answered 4xx
 *
 * And one route per body type, each answering JSON built from what it parsed:
 *
 *   POST /form    urlencoded `a=1&b=two`        -> {"a":"1","b":"two"}
 *   POST /upload  multipart: field + 1 KiB file -> {"field":"v","size":1024}
 *   POST /binary  1 KiB application/octet-stream -> {"size":1024}
 *   POST /text    text/plain `hello world`      -> {"length":11}
 *   POST /xml     `<root><n>7</n></root>`       -> {"n":7}  (only where the
 *                 framework parses XML itself; see UNSUPPORTED in ../wrk.ts)
 *
 * @bunnery/common and @bunnery/nest run with `retainBuffer: false`: no other framework
 * keeps a body's bytes, so they do not either (the library default keeps them).
 *
 * Targets (`targets/*.ts`): @bunnery/common, @bunnery/nest, express, hono,
 * elysia, elysia2, bun-serve (Bun's native `routes`). hyper-express is a Node.js addon and runs from
 * `../hyper-express/scenarios.mjs` instead (see `../wrk.ts`); bunavel and
 * Hyper are served from their own directories (`../bunavel/scenarios.ts`,
 * `../hyper/scenarios.ts`), each for a tsconfig of its own.
 */
import process from "node:process";
import { serve } from "./shared";

/** Each target's entry, loaded only when asked for. */
const TARGETS: Record<
  string,
  () => Promise<{ start: () => number | Promise<number> }>
> = {
  "bun-common": () => import("./targets/bun-common"),
  "bun-nest": () => import("./targets/bun-nest"),
  express: () => import("./targets/express"),
  hono: () => import("./targets/hono"),
  elysia: () => import("./targets/elysia"),
  elysia2: () => import("./targets/elysia2"),
  "bun-serve": () => import("./targets/bun-serve"),
};

if (import.meta.main) {
  const target = process.argv[2] ?? "";
  const load = TARGETS[target];
  if (!load) {
    throw new Error(`unknown target ${target}`);
  }
  await serve((await load()).start);
}
