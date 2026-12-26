/**
 * The route callbacks that read a body left unread by `deferBody` themselves,
 * under options of their own: every `requestParsing()` middleware. The router
 * reads a deferred body before the first route callback with the options set
 * so far, which for `app.post(path, requestParsing({ parseBody }), handler)`
 * was the adapter's cap, before the route's own could raise it. So the read
 * waits for the first route callback that is not one of these, as
 * `express.json({ limit })` in a route reads the body itself in Express.
 */
const readers = /* @__PURE__ */ new WeakSet<object>();

/** Marks `callback` as reading a deferred body itself. */
export function markDeferredBodyReader(callback: object): void {
  readers.add(callback);
}

/** Whether `callback` reads a deferred body itself, so the router leaves it. */
export function isDeferredBodyReader(callback: object): boolean {
  return readers.has(callback);
}
