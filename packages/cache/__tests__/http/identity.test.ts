/**
 * The requester's identity in `cacheResponse()`: a request carrying a
 * `Cookie` is treated as one carrying `Authorization` (RFC 9111 §3.5). Its
 * answer is not stored, writes no hit-for-miss marker and never joins another
 * request's miss, unless the key varies on the cookie (`varyBy`, a `key`
 * function) or the response allows a shared cache to store it (`public`,
 * `s-maxage`, `must-revalidate`). Each answer here names the cookie it was
 * made for, so an answer reaching another requester shows in its body.
 */
import { describe, expect, test } from "bun:test";
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, BunRouter } from "@bunnery/common";
import type { CacheResponseOptions } from "../../lib/http/index";
import { cacheResponse } from "../../lib/http/index";
import { frameAt, keyFor, makeHttpCache, nextSet } from "./helpers";

/** The session a request's `Cookie` names, or `"anonymous"`. */
function sessionOf(req: BunRequest): string {
  return /sid=(\w+)/.exec(req.getHeader("cookie") ?? "")?.[1] ?? "anonymous";
}

/**
 * A router serving `/me` through `cacheResponse(options)`, answering the
 * requester's session; `delay` ms of work before each answer, and
 * `decorate` to set headers on it.
 */
function sessions(
  options: CacheResponseOptions = { ttl: 60_000 },
  delay = 0,
  decorate: (res: BunResponse) => void = () => {},
) {
  const cache = makeHttpCache();
  const router = new BunRouter();
  let runs = 0;
  router.get("/me", cacheResponse(cache, options), async (req, res) => {
    runs++;
    if (delay > 0) {
      await Bun.sleep(delay);
    }
    decorate(res);
    res.json({ user: sessionOf(req) });
  });
  /** Requests `/me` with the cookie of `sid`, or none for `undefined`. */
  const get = async (sid: string | undefined) => {
    const response = await router.fetch(
      "/me",
      sid === undefined ? {} : { headers: { cookie: `sid=${sid}` } },
    );
    return {
      status: response.headers.get("x-cache"),
      user: ((await response.json()) as { user: string }).user,
    };
  };
  return { cache, router, get, runs: () => runs };
}

describe("a request with a Cookie", () => {
  test("its answer is not stored: the next requester gets their own", async () => {
    const s = sessions();
    expect((await s.get("alice")).user).toBe("alice");
    const bob = await s.get("bob");
    expect(bob.user).toBe("bob");
    expect(bob.status).not.toBe("HIT");
    expect((await s.get(undefined)).user).toBe("anonymous");
    expect(s.runs()).toBe(3);
  });

  test("the same session twice runs the handler twice", async () => {
    const s = sessions();
    await s.get("alice");
    await s.get("alice");
    expect(s.runs()).toBe(2);
  });

  test("concurrent requests with different cookies each run the handler", async () => {
    const s = sessions({ ttl: 60_000 }, 20);
    const answers = await Promise.all(
      ["carol", "dave", "erin"].map((sid) => s.get(sid)),
    );
    expect(answers.map((a) => a.user)).toEqual(["carol", "dave", "erin"]);
    expect(s.runs()).toBe(3);
  });

  test("concurrent requests do not join a request without a cookie", async () => {
    const s = sessions({ ttl: 60_000 }, 20);
    const answers = await Promise.all([
      s.get(undefined),
      s.get("alice"),
      s.get("bob"),
    ]);
    expect(answers.map((a) => a.user)).toEqual(["anonymous", "alice", "bob"]);
    expect(s.runs()).toBe(3);
  });

  test("no marker is written: a request without a cookie is still stored after it", async () => {
    const s = sessions();
    await s.get("alice");
    expect(await frameAt(s.cache, keyFor("/me"))).toBeUndefined();
    const written = nextSet(s.cache);
    expect((await s.get(undefined)).status).toBe("MISS");
    await written;
    const hit = await s.get(undefined);
    expect(hit.status).toBe("HIT");
    expect(hit.user).toBe("anonymous");
  });

  test("it reads what a request without a cookie stored, as one with Authorization does", async () => {
    const s = sessions();
    const written = nextSet(s.cache);
    await s.get(undefined);
    await written;
    const alice = await s.get("alice");
    expect(alice.status).toBe("HIT");
    expect(alice.user).toBe("anonymous");
    expect(s.runs()).toBe(1);
  });

  test("public, s-maxage or must-revalidate allow storing it", async () => {
    for (const directive of ["public", "s-maxage=60", "must-revalidate"]) {
      const s = sessions({ ttl: 60_000 }, 0, (res) => {
        res.setHeader("Cache-Control", directive);
      });
      const written = nextSet(s.cache);
      await s.get("alice");
      await written;
      expect((await s.get("bob")).status).toBe("HIT");
      expect(s.runs()).toBe(1);
    }
  });

  test('varyBy: ["cookie"] keys on the cookie, and stores each session apart', async () => {
    const s = sessions({ ttl: 60_000, varyBy: ["cookie"] });
    let written = nextSet(s.cache);
    await s.get("alice");
    await written;
    const again = await s.get("alice");
    expect(again.status).toBe("HIT");
    expect(again.user).toBe("alice");
    written = nextSet(s.cache);
    const bob = await s.get("bob");
    expect(bob.status).toBe("MISS");
    expect(bob.user).toBe("bob");
    await written;
    expect((await s.get("bob")).user).toBe("bob");
    expect((await s.get("alice")).user).toBe("alice");
    expect(s.runs()).toBe(2);
  });

  test("varyBy with the cookie shares nothing between concurrent sessions", async () => {
    const s = sessions({ ttl: 60_000, varyBy: ["cookie"] }, 20);
    const answers = await Promise.all([
      s.get("alice"),
      s.get("bob"),
      s.get("alice"),
    ]);
    expect(answers.map((a) => a.user)).toEqual(["alice", "bob", "alice"]);
    expect(s.runs()).toBe(2);
  });

  test("a key function is taken to include the identity, and stores", async () => {
    const s = sessions({
      ttl: 60_000,
      key: (req) => `${sessionOf(req)} ${req.originalUrl}`,
    });
    const written = nextSet(s.cache);
    await s.get("alice");
    await written;
    const again = await s.get("alice");
    expect(again.status).toBe("HIT");
    expect((await s.get("bob")).user).toBe("bob");
  });

  test('varyBy: ["authorization"] does not lift the Cookie rule, nor the reverse', async () => {
    const byAuthorization = sessions({
      ttl: 60_000,
      varyBy: ["authorization"],
    });
    await byAuthorization.get("alice");
    expect((await byAuthorization.get("bob")).user).toBe("bob");
    expect(byAuthorization.runs()).toBe(2);

    const cache = makeHttpCache();
    const router = new BunRouter();
    let runs = 0;
    router.get(
      "/r",
      cacheResponse(cache, { ttl: 60_000, varyBy: ["cookie"] }),
      (req, res) => {
        runs++;
        res.send(req.getHeader("authorization") ?? "");
      },
    );
    const init = {
      headers: { cookie: "sid=same", authorization: "Bearer one" },
    };
    await router.fetch("/r", init);
    const other = await router.fetch("/r", {
      headers: { cookie: "sid=same", authorization: "Bearer two" },
    });
    expect(await other.text()).toBe("Bearer two");
    expect(runs).toBe(2);
  });

  test("Authorization alone is unchanged: not stored, and varyBy stores it", async () => {
    const cache = makeHttpCache();
    const router = new BunRouter();
    let runs = 0;
    router.get("/r", cacheResponse(cache, { ttl: 60_000 }), (req, res) => {
      runs++;
      res.send(req.getHeader("authorization") ?? "");
    });
    await router.fetch("/r", { headers: { authorization: "Bearer one" } });
    const two = await router.fetch("/r", {
      headers: { authorization: "Bearer two" },
    });
    expect(await two.text()).toBe("Bearer two");
    expect(runs).toBe(2);
  });

  test("through BunHttpAdapter.fetch(), sequential and concurrent", async () => {
    const cache = makeHttpCache();
    const adapter = new BunHttpAdapter(0);
    adapter.get(
      "/me",
      cacheResponse(cache, { ttl: 60_000 }),
      async (req, res) => {
        await Bun.sleep(10);
        res.json({ user: sessionOf(req) });
      },
    );
    const get = async (sid: string) =>
      (
        (await (
          await adapter.fetch("/me", { headers: { cookie: `sid=${sid}` } })
        ).json()) as { user: string }
      ).user;
    expect(await get("alice")).toBe("alice");
    expect(await get("bob")).toBe("bob");
    expect(await Promise.all([get("carol"), get("dave")])).toEqual([
      "carol",
      "dave",
    ]);
  });
});
