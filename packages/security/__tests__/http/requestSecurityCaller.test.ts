/**
 * `requestSecurity()` by the caller's own `Request`. A socket-free
 * `router.fetch(request)` serves a copy of it, so `req.request` is not that
 * object; after the fetch threw, `requestSecurity(request)` answers what
 * `requestSecurity(req)` does, through `bunRequestOf`. Every form: the
 * `BunRequest`, `req.request`, the caller's `Request`, a foreign `Request`
 * and a request-like that `fetch()` serves as passed.
 */
import { describe, expect, it } from "bun:test";
import { BunRouter, noopLogger } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { createSecurity } from "../../lib/index";
import { requestSecurity, securityMiddleware } from "../../lib/http/index";

/** A guarded router whose `/broken` records its request and throws. */
function failing(): { router: BunRouter; seen: BunRequest[] } {
  const security = createSecurity<BunRequest>({
    policy: { limits: [{ id: "ip", limit: 100, window: "1m" }] },
    logger: () => {},
  });
  const router = new BunRouter();
  router.setLogger(noopLogger);
  router.use(securityMiddleware(security, { logger: () => {}, router }));
  const seen: BunRequest[] = [];
  router.get("/broken", (req) => {
    seen.push(req);
    throw new Error("the database is down");
  });
  return { router, seen };
}

/** `router.fetch(request)` from a client address, which throws. */
async function throwing(router: BunRouter, request: Request): Promise<void> {
  await expect(
    router.fetch(request, { remoteAddress: "198.51.100.7" }),
  ).rejects.toThrow("the database is down");
}

describe("requestSecurity() after router.fetch(request) threw", () => {
  it("answers by the caller's Request what it answers by the BunRequest", async () => {
    const { router, seen } = failing();
    const request = new Request("http://localhost/broken");
    await throwing(router, request);
    const req = seen[0];
    expect(req.request).not.toBe(request);
    const byReq = requestSecurity(req);
    expect(byReq?.decision).toBeDefined();
    expect(byReq?.facts?.routeKey).toBe("GET /broken");
    const byCaller = requestSecurity(request);
    expect(byCaller).toEqual(byReq);
    expect(byCaller?.decision).toBe(byReq?.decision);
  });

  it("answers the same by req.request", async () => {
    const { router, seen } = failing();
    const request = new Request("http://localhost/broken");
    await throwing(router, request);
    expect(requestSecurity(seen[0].request)?.decision).toBe(
      requestSecurity(seen[0])?.decision,
    );
  });

  it("control: undefined for a foreign Request", async () => {
    const { router } = failing();
    await throwing(router, new Request("http://localhost/broken"));
    expect(
      requestSecurity(new Request("http://localhost/broken")),
    ).toBeUndefined();
  });

  it("answers by a request-like, which fetch() serves as passed", async () => {
    const { router, seen } = failing();
    const foreign = {
      url: "http://localhost/broken",
      method: "GET",
      headers: new Headers(),
      signal: new AbortController().signal,
      body: null,
      bodyUsed: false,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Request;
    await throwing(router, foreign);
    expect(seen[0].request).toBe(foreign);
    expect(requestSecurity(foreign)?.facts?.routeKey).toBe("GET /broken");
  });
});
