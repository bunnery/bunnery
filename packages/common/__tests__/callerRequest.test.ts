/**
 * `bunRequestOf(request)`: the `BunRequest` a socket-free `fetch(request)`
 * served for the caller's own `Request`, whose copy is `req.request`. A
 * served request, one `fetch(path, init)` built and a foreign `Request` have
 * none. Held weakly: nothing outlives the caller's `Request`.
 */
import type { BunRequest } from "../lib";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter, BunRouter, bunRequestOf, noopLogger } from "../lib";

/** A router whose `/seen` records each request it serves and answers, and whose `/broken` records it and throws. */
function recording(): { router: BunRouter; seen: BunRequest[] } {
  const router = new BunRouter();
  router.setLogger(noopLogger);
  const seen: BunRequest[] = [];
  router.get("/seen", (req, res) => {
    seen.push(req);
    res.send("ok");
  });
  router.get("/broken", (req) => {
    seen.push(req);
    throw new Error("the database is down");
  });
  return { router, seen };
}

const adapters: BunHttpAdapter[] = [];
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()));
});

describe("bunRequestOf()", () => {
  it("answers the BunRequest fetch(request) served for the caller's Request", async () => {
    const { router, seen } = recording();
    const request = new Request("http://localhost/seen");
    await router.fetch(request);
    expect(bunRequestOf(request)).toBe(seen[0]);
    // The reason it exists: the handlers saw a copy.
    expect(seen[0]?.request).not.toBe(request);
  });

  it("answers it after fetch(request) threw", async () => {
    const { router, seen } = recording();
    const request = new Request("http://localhost/broken");
    await expect(router.fetch(request)).rejects.toThrow("the database is down");
    expect(bunRequestOf(request)).toBe(seen[0]);
  });

  it("answers the adapter's request too", async () => {
    const app = new BunHttpAdapter(0, { logger: noopLogger });
    adapters.push(app);
    const seen: BunRequest[] = [];
    app.get("/seen", (req, res) => {
      seen.push(req);
      res.send("ok");
    });
    const request = new Request("http://localhost/seen");
    await app.fetch(request);
    expect(bunRequestOf(request)).toBe(seen[0]);
  });

  it("control: undefined for a Request it never served, for req.request and for one fetch(path) built", async () => {
    const { router, seen } = recording();
    await router.fetch("/seen");
    expect(bunRequestOf(new Request("http://localhost/seen"))).toBeUndefined();
    // `req.request` is the copy (or the request built), never a caller's.
    expect(bunRequestOf(seen[0].request)).toBeUndefined();
  });

  it("undefined for a request a server served, which is not copied", async () => {
    const app = new BunHttpAdapter(0, { logger: noopLogger });
    adapters.push(app);
    let served: Request | undefined;
    app.get("/seen", (req, res) => {
      served = req.request;
      res.send("ok");
    });
    await app.listen(0);
    const answer = await fetch(new URL("/seen", app.url));
    expect(await answer.text()).toBe("ok");
    expect(served).toBeInstanceOf(Request);
    expect(bunRequestOf(served!)).toBeUndefined();
  });
});

describe("what bunRequestOf() keeps", () => {
  /** Serves one `fetch(request)` in a scope of its own, answering weak references to the caller's Request and the BunRequest, and the Request when `keep` is set. */
  async function serveOnce(keep: boolean): Promise<{
    caller: WeakRef<Request>;
    served: WeakRef<BunRequest>;
    kept: Request | undefined;
  }> {
    const { router, seen } = recording();
    const request = new Request("http://localhost/seen");
    await (await router.fetch(request)).text();
    // Checked before the weak reference exists: a `deref()` keeps its
    // target alive until the current job ends.
    expect(bunRequestOf(request)).toBe(seen[0]);
    const served = new WeakRef(seen.splice(0)[0]);
    return {
      caller: new WeakRef(request),
      served,
      kept: keep ? request : undefined,
    };
  }

  /** Collects until `ref` is gone, or gives up after `rounds`. */
  async function collected(
    ref: WeakRef<object>,
    rounds = 50,
  ): Promise<boolean> {
    for (let round = 0; round < rounds; round++) {
      Bun.gc(true);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (ref.deref() === undefined) {
        return true;
      }
    }
    return false;
  }

  it("holds nothing once the caller drops its Request", async () => {
    const { caller, served } = await serveOnce(false);
    expect(await collected(caller)).toBe(true);
    expect(await collected(served)).toBe(true);
  });

  it("control: keeps the BunRequest while the caller keeps its Request", async () => {
    const { served, kept } = await serveOnce(true);
    expect(await collected(served, 5)).toBe(false);
    expect(bunRequestOf(kept!)).toBe(served.deref());
  });
});
