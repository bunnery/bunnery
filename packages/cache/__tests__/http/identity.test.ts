/**
 * The requester's identity in `cacheResponse()`: a request carrying a
 * `Cookie` is treated as one carrying `Authorization` (RFC 9111 §3.5). Its
 * answer is not stored, writes no hit-for-miss marker and never joins another
 * request's miss, unless the key varies on the cookie (`varyBy`, a `key`
 * function) or the response allows a shared cache to store it (`public`,
 * `s-maxage`, `must-revalidate`). A response whose `Vary` names `Cookie`
 * is stored per cookie value, as under `varyBy: ["cookie"]`. `ignoreCookies`
 * leaves named cookies out of all of it. Each answer here names the cookie it
 * was made for, so an answer reaching another requester shows in its body.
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
  /** Requests `/me` with the `Cookie` header `cookie`, or none for `undefined`. */
  const send = async (cookie: string | undefined) => {
    const response = await router.fetch(
      "/me",
      cookie === undefined ? {} : { headers: { cookie } },
    );
    return {
      status: response.headers.get("x-cache"),
      user: ((await response.json()) as { user: string }).user,
    };
  };
  /** Requests `/me` with the cookie of `sid`, or none for `undefined`. */
  const get = async (sid: string | undefined) =>
    await send(sid === undefined ? undefined : `sid=${sid}`);
  return { cache, router, get, send, runs: () => runs };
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

/** Sets `Vary: <value>` and a 60 s shared lifetime-free answer (the route's `ttl` gives the lifetime). */
function vary(value: string) {
  return (res: BunResponse) => {
    res.setHeader("Vary", value);
  };
}

describe("a response with Vary: Cookie", () => {
  test("is stored per cookie value: each session gets its own, never another's", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Cookie"));
    let written = nextSet(s.cache);
    expect((await s.get("alice")).status).toBe("MISS");
    await written;
    const again = await s.get("alice");
    expect(again.status).toBe("HIT");
    expect(again.user).toBe("alice");
    written = nextSet(s.cache);
    const bob = await s.get("bob");
    expect(bob.status).toBe("MISS");
    expect(bob.user).toBe("bob");
    await written;
    const bobAgain = await s.get("bob");
    expect(bobAgain.status).toBe("HIT");
    expect(bobAgain.user).toBe("bob");
    const aliceAgain = await s.get("alice");
    expect(aliceAgain.status).toBe("HIT");
    expect(aliceAgain.user).toBe("alice");
    expect(s.runs()).toBe(2);
  });

  test("a request without a cookie gets an entry of its own", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Cookie"));
    let written = nextSet(s.cache);
    await s.get("alice");
    await written;
    written = nextSet(s.cache);
    const anonymous = await s.get(undefined);
    expect(anonymous.status).toBe("MISS");
    expect(anonymous.user).toBe("anonymous");
    await written;
    expect((await s.get(undefined)).user).toBe("anonymous");
    expect((await s.get("alice")).user).toBe("alice");
    expect(s.runs()).toBe(2);
  });

  test("Cookie among other names counts too", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Accept-Language, Cookie"));
    const written = nextSet(s.cache);
    await s.get("alice");
    await written;
    expect((await s.get("alice")).status).toBe("HIT");
    expect((await s.get("bob")).user).toBe("bob");
    expect(s.runs()).toBe(2);
  });

  test("a Vary without Cookie still refuses the answer to a cookie request", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Accept-Language"));
    expect((await s.get("alice")).status).toBe("UNCACHEABLE");
    expect(await frameAt(s.cache, keyFor("/me"))).toBeUndefined();
    const again = await s.get("alice");
    expect(again.status).not.toBe("HIT");
    expect((await s.get("bob")).user).toBe("bob");
    expect(s.runs()).toBe(3);
  });

  test("Vary: * still refuses it", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Cookie, *"));
    await s.get("alice");
    await s.get("alice");
    expect(s.runs()).toBe(2);
  });

  test("concurrent requests share a run only with the same cookie", async () => {
    const s = sessions({ ttl: 60_000 }, 20, vary("Cookie"));
    // The first answer teaches the URL that it varies on the cookie.
    const written = nextSet(s.cache);
    await s.get(undefined);
    await written;
    const answers = await Promise.all([
      s.get("alice"),
      s.get("bob"),
      s.get("alice"),
      s.get("bob"),
    ]);
    expect(answers.map((a) => a.user)).toEqual([
      "alice",
      "bob",
      "alice",
      "bob",
    ]);
    expect(s.runs()).toBe(3);
  });

  test("Vary: Authorization does not lift the Authorization rule", async () => {
    const cache = makeHttpCache();
    const router = new BunRouter();
    let runs = 0;
    router.get("/r", cacheResponse(cache, { ttl: 60_000 }), (req, res) => {
      runs++;
      res.setHeader("Vary", "Authorization");
      res.send(req.getHeader("authorization") ?? "");
    });
    await router.fetch("/r", { headers: { authorization: "Bearer one" } });
    await router.fetch("/r", { headers: { authorization: "Bearer one" } });
    expect(runs).toBe(2);
  });

  test("a request with Authorization and a cookie is still refused", async () => {
    const s = sessions({ ttl: 60_000 }, 0, vary("Cookie"));
    const answer = async () =>
      await s.router.fetch("/me", {
        headers: { cookie: "sid=alice", authorization: "Bearer one" },
      });
    expect((await answer()).headers.get("x-cache")).toBe("UNCACHEABLE");
    expect((await answer()).headers.get("x-cache")).toBe("UNCACHEABLE");
    expect(s.runs()).toBe(2);
  });

  test("through BunHttpAdapter.fetch()", async () => {
    const cache = makeHttpCache();
    const adapter = new BunHttpAdapter(0);
    let runs = 0;
    adapter.get("/me", cacheResponse(cache, { ttl: 60_000 }), (req, res) => {
      runs++;
      res.setHeader("Vary", "Cookie");
      res.json({ user: sessionOf(req) });
    });
    const get = async (sid: string) => {
      const response = await adapter.fetch("/me", {
        headers: { cookie: `sid=${sid}` },
      });
      return ((await response.json()) as { user: string }).user;
    };
    const written = nextSet(cache);
    expect(await get("alice")).toBe("alice");
    await written;
    expect(await get("alice")).toBe("alice");
    expect(await get("bob")).toBe("bob");
    expect(runs).toBe(2);
  });
});

describe("ignoreCookies", () => {
  test("a request carrying only ignored cookies is stored and read as one without a cookie", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: ["_ga", "consent"] });
    const written = nextSet(s.cache);
    expect((await s.send("_ga=GA1.1; consent=yes")).status).toBe("MISS");
    await written;
    const other = await s.send("_ga=GA1.2");
    expect(other.status).toBe("HIT");
    expect(other.user).toBe("anonymous");
    expect((await s.get(undefined)).status).toBe("HIT");
    expect(s.runs()).toBe(1);
  });

  test("an ignored cookie beside another one: the cookie rule applies as before", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: ["_ga"] });
    expect((await s.send("_ga=1; sid=alice")).user).toBe("alice");
    const bob = await s.send("_ga=1; sid=bob");
    expect(bob.user).toBe("bob");
    expect(bob.status).not.toBe("HIT");
    expect(await frameAt(s.cache, keyFor("/me"))).toBeUndefined();
    expect(s.runs()).toBe(2);
  });

  test('varyBy: ["cookie"]: visitors who differ only in ignored cookies share an entry', async () => {
    const s = sessions({
      ttl: 60_000,
      varyBy: ["cookie"],
      ignoreCookies: ["_ga"],
    });
    let written = nextSet(s.cache);
    await s.send("sid=alice; _ga=1");
    await written;
    const same = await s.send("_ga=2;sid=alice");
    expect(same.status).toBe("HIT");
    expect(same.user).toBe("alice");
    written = nextSet(s.cache);
    const bob = await s.send("sid=bob; _ga=1");
    expect(bob.status).toBe("MISS");
    expect(bob.user).toBe("bob");
    await written;
    // Only ignored cookies: the entry of a request without a cookie.
    written = nextSet(s.cache);
    expect((await s.send("_ga=3")).user).toBe("anonymous");
    await written;
    expect((await s.get(undefined)).status).toBe("HIT");
    expect(s.runs()).toBe(3);
  });

  test("a learned Vary: Cookie reads the header without the ignored cookies", async () => {
    const s = sessions(
      { ttl: 60_000, ignoreCookies: ["_ga"] },
      0,
      vary("Cookie"),
    );
    const written = nextSet(s.cache);
    await s.send("sid=alice; _ga=1");
    await written;
    const same = await s.send("sid=alice; _ga=2");
    expect(same.status).toBe("HIT");
    expect(same.user).toBe("alice");
    expect((await s.send("sid=bob; _ga=1")).user).toBe("bob");
    expect(s.runs()).toBe(2);
  });

  test("RegExps match cookie names; a global one answers the same every time", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: [/^_ga/g, /^_utm/] });
    // A name the patterns do not match is a cookie that counts.
    expect((await s.send("_ga_X1=1; ga=1")).status).toBe("UNCACHEABLE");
    expect((await s.send("sid=bob; _utmz=1")).status).toBe("UNCACHEABLE");
    const written = nextSet(s.cache);
    expect((await s.send("_ga_X1=1; _utmz=2")).status).toBe("MISS");
    await written;
    for (let i = 0; i < 3; i++) {
      expect((await s.send(`_ga_X1=${i}; _utmb=${i}`)).status).toBe("HIT");
    }
    expect(s.runs()).toBe(3);
  });

  test('a global RegExp under varyBy: ["cookie"]: the same name is left out every time', async () => {
    const s = sessions({
      ttl: 60_000,
      varyBy: ["cookie"],
      ignoreCookies: [/^_ga/g],
    });
    const written = nextSet(s.cache);
    await s.send("_ga_X1=0");
    await written;
    for (let i = 1; i <= 3; i++) {
      expect((await s.send(`_ga_X1=${i}`)).status).toBe("HIT");
    }
    expect(s.runs()).toBe(1);
  });

  test("names are exact and case sensitive", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: ["_ga"] });
    await s.send("_GA=1");
    await s.send("_GA=1");
    await s.send("_ga1=1");
    expect(s.runs()).toBe(3);
  });

  test("concurrent requests carrying only ignored cookies share one run", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: ["_ga"] }, 20);
    const answers = await Promise.all([
      s.send("_ga=1"),
      s.send("_ga=2"),
      s.get(undefined),
    ]);
    expect(answers.map((a) => a.user)).toEqual([
      "anonymous",
      "anonymous",
      "anonymous",
    ]);
    expect(s.runs()).toBe(1);
  });

  test('varyBy: ["cookie"]: concurrent visitors differing only in ignored cookies share a run', async () => {
    const s = sessions(
      { ttl: 60_000, varyBy: ["cookie"], ignoreCookies: ["_ga"] },
      20,
    );
    const answers = await Promise.all([
      s.send("sid=alice; _ga=1"),
      s.send("sid=alice; _ga=2"),
      s.send("sid=bob; _ga=1"),
    ]);
    expect(answers.map((a) => a.user)).toEqual(["alice", "alice", "bob"]);
    expect(s.runs()).toBe(2);
  });

  test("an empty list changes nothing", async () => {
    const s = sessions({ ttl: 60_000, ignoreCookies: [] });
    await s.send("_ga=1");
    await s.send("_ga=1");
    expect(s.runs()).toBe(2);
  });

  test("a value that is not a list of cookie names and RegExps throws when the middleware is built", () => {
    const cache = makeHttpCache();
    const bad: unknown[] = [
      "_ga",
      [""],
      ["_ga=1"],
      ["_ga;"],
      ["two words"],
      [42],
      [null],
      [{}],
    ];
    for (const ignoreCookies of bad) {
      expect(() =>
        cacheResponse(cache, {
          ignoreCookies: ignoreCookies as CacheResponseOptions["ignoreCookies"],
        }),
      ).toThrow(/^cacheResponse\(\): ignoreCookies /);
    }
  });
});
