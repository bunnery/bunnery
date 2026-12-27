import type { BunHttpAdapter, BunRequest } from "@bunnery/nest";

/** How many answers went out, by status code. */
export const counts = new Map<number, number>();

/** When each request still being answered started. */
const started = new WeakMap<BunRequest, number>();

/** Times and counts every request the adapter serves. */
export function logEveryRequest(adapter: BunHttpAdapter) {
  adapter.setOnRequestHook((req, _res, done) => {
    started.set(req, performance.now());
    done();
  });

  adapter.setOnResponseHook((req, res) => {
    const begun = started.get(req) ?? performance.now();
    const ms = (performance.now() - begun).toFixed(1);
    const status = res.statusCode;
    counts.set(status, (counts.get(status) ?? 0) + 1);
    console.log(`${req.method} ${req.originalUrl} ${status} ${ms} ms`);
  });
}
