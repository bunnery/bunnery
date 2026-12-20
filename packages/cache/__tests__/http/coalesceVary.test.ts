/**
 * `coalesceRequests()` and the answer's `Vary` (RFC 9111 §4.1): a follower
 * gets the leader's answer only when it sends the leader's values for every
 * request header the answer names, and never for `Vary: *`; the others run
 * the handler themselves. Each answer names the header value it was made for.
 * `ignoreCookies` leaves named cookies out of the default key's cookie check
 * and out of the `Cookie` values compared.
 */
import { describe, expect, test } from "bun:test";
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, BunRouter, createDeferred } from "@bunnery/common";
import { coalesceRequests } from "../../lib/http/index";

/**
 * A router with `coalesceRequests(options)` before a gated `/c` handler that
 * sets `Vary: <vary>` and answers the request's `X-Tenant`.
 */
function varying(
  vary: string,
  options?: Parameters<typeof coalesceRequests>[0],
) {
  const router = new BunRouter();
  const gate = createDeferred<void>();
  let runs = 0;
  router.get("/c", coalesceRequests(options), async (req: BunRequest, res) => {
    runs++;
    await gate.promise;
    res.setHeader("Vary", vary);
    res.send(`tenant ${req.getHeader("x-tenant") ?? "none"}`);
  });
  /** Starts one request per tenant (`undefined` sends no header), and waits until they are in flight. */
  const fire = async (tenants: (string | undefined)[]) => {
    const pending = tenants.map((tenant) =>
      router.fetch(
        "/c",
        tenant === undefined ? {} : { headers: { "x-tenant": tenant } },
      ),
    );
    await Bun.sleep(5);
    return pending;
  };
  /** Opens the gate and answers each body, in order. */
  const bodies = async (pending: Promise<Response>[]) => {
    gate.resolve();
    return await Promise.all(
      (await Promise.all(pending)).map(async (r) => await r.text()),
    );
  };
  return { fire, bodies, runs: () => runs };
}

describe("coalesceRequests() and Vary", () => {
  test("a follower sending another value of the varied header runs the handler itself", async () => {
    const v = varying("X-Tenant");
    const pending = await v.fire(["a", "b", "a", undefined]);
    expect(await v.bodies(pending)).toEqual([
      "tenant a",
      "tenant b",
      "tenant a",
      "tenant none",
    ]);
    // The leader (a) and the second a share; b and the bare one run again.
    expect(v.runs()).toBe(3);
  });

  test("followers sending the leader's value still share its run", async () => {
    const v = varying("x-tenant");
    const pending = await v.fire(["a", "a", "a"]);
    expect(await v.bodies(pending)).toEqual([
      "tenant a",
      "tenant a",
      "tenant a",
    ]);
    expect(v.runs()).toBe(1);
  });

  test("several names: every one must match", async () => {
    const v = varying("Accept-Language, X-Tenant");
    const pending = await v.fire(["a", "b"]);
    expect(await v.bodies(pending)).toEqual(["tenant a", "tenant b"]);
    expect(v.runs()).toBe(2);
  });

  test("Vary: * is never shared", async () => {
    const v = varying("*");
    const pending = await v.fire(["a", "a", "b"]);
    expect(await v.bodies(pending)).toEqual([
      "tenant a",
      "tenant a",
      "tenant b",
    ]);
    expect(v.runs()).toBe(3);
  });

  test("a header only in Vary next to *: still never shared", async () => {
    const v = varying("X-Tenant, *");
    const pending = await v.fire(["a", "a"]);
    await v.bodies(pending);
    expect(v.runs()).toBe(2);
  });

  test("a key function does not lift the check", async () => {
    const v = varying("X-Tenant", { key: (req) => req.originalUrl });
    const pending = await v.fire(["a", "b"]);
    expect(await v.bodies(pending)).toEqual(["tenant a", "tenant b"]);
    expect(v.runs()).toBe(2);
  });

  test("Vary on a header the default key already holds apart (Cookie) is shared", async () => {
    const v = varying("Cookie");
    const pending = await v.fire([undefined, undefined, undefined]);
    await v.bodies(pending);
    expect(v.runs()).toBe(1);
  });

  test("through BunHttpAdapter.fetch()", async () => {
    const adapter = new BunHttpAdapter(0);
    let runs = 0;
    adapter.get("/c", coalesceRequests(), async (req, res) => {
      runs++;
      await Bun.sleep(20);
      res.setHeader("Vary", "X-Api-Key");
      res.json({ tenant: req.getHeader("x-api-key") });
    });
    const get = async (key: string) =>
      (
        (await (
          await adapter.fetch("/c", { headers: { "x-api-key": key } })
        ).json()) as { tenant: string }
      ).tenant;
    expect(await Promise.all([get("A"), get("B")])).toEqual(["A", "B"]);
    expect(runs).toBe(2);
  });
});

/**
 * A router with `coalesceRequests(options)` before a gated `/c` handler that
 * sets `Vary: <vary>` (none for `undefined`) and answers the request's
 * `sid` cookie.
 */
function cookied(
  vary: string | undefined,
  options?: Parameters<typeof coalesceRequests>[0],
) {
  const router = new BunRouter();
  const gate = createDeferred<void>();
  let runs = 0;
  router.get("/c", coalesceRequests(options), async (req: BunRequest, res) => {
    runs++;
    await gate.promise;
    if (vary !== undefined) {
      res.setHeader("Vary", vary);
    }
    const sid = /sid=(\w+)/.exec(req.getHeader("cookie") ?? "")?.[1];
    res.send(`sid ${sid ?? "none"}`);
  });
  /** Starts one request per `Cookie` header (`undefined` sends none), and waits until they are in flight. */
  const fire = async (cookies: (string | undefined)[]) => {
    const pending = cookies.map((cookie) =>
      router.fetch("/c", cookie === undefined ? {} : { headers: { cookie } }),
    );
    await Bun.sleep(5);
    return pending;
  };
  /** Opens the gate and answers each body, in order. */
  const bodies = async (pending: Promise<Response>[]) => {
    gate.resolve();
    return await Promise.all(
      (await Promise.all(pending)).map(async (r) => await r.text()),
    );
  };
  return { fire, bodies, runs: () => runs };
}

describe("coalesceRequests() and ignoreCookies", () => {
  test("requests carrying only ignored cookies are coalesced as ones without a cookie", async () => {
    const c = cookied(undefined, { ignoreCookies: ["_ga", /^_utm/] });
    const pending = await c.fire(["_ga=1", "_ga=2; _utmz=3", undefined]);
    expect(await c.bodies(pending)).toEqual([
      "sid none",
      "sid none",
      "sid none",
    ]);
    expect(c.runs()).toBe(1);
  });

  test("without the option, a request with any cookie runs on its own", async () => {
    const c = cookied(undefined);
    const pending = await c.fire(["_ga=1", "_ga=2", undefined]);
    await c.bodies(pending);
    expect(c.runs()).toBe(3);
  });

  test("an ignored cookie beside another one: the request runs on its own", async () => {
    const c = cookied(undefined, { ignoreCookies: ["_ga"] });
    const pending = await c.fire([undefined, "_ga=1; sid=alice"]);
    expect(await c.bodies(pending)).toEqual(["sid none", "sid alice"]);
    expect(c.runs()).toBe(2);
  });

  test("Vary: Cookie compares the cookies without the ignored ones", async () => {
    const c = cookied("Cookie", {
      key: (req) => req.originalUrl,
      ignoreCookies: ["_ga"],
    });
    const pending = await c.fire([
      "sid=alice; _ga=1",
      "_ga=2; sid=alice",
      "sid=bob; _ga=1",
    ]);
    expect(await c.bodies(pending)).toEqual([
      "sid alice",
      "sid alice",
      "sid bob",
    ]);
    expect(c.runs()).toBe(2);
  });

  test("Vary: Cookie: only ignored cookies match no cookie at all", async () => {
    const c = cookied("Cookie", {
      key: (req) => req.originalUrl,
      ignoreCookies: ["_ga"],
    });
    const pending = await c.fire(["_ga=3", undefined, "sid=alice"]);
    expect(await c.bodies(pending)).toEqual([
      "sid none",
      "sid none",
      "sid alice",
    ]);
    expect(c.runs()).toBe(2);
  });

  test("without the option, Vary: Cookie compares the whole header", async () => {
    const c = cookied("Cookie", { key: (req) => req.originalUrl });
    const pending = await c.fire(["sid=alice; _ga=1", "sid=alice; _ga=2"]);
    await c.bodies(pending);
    expect(c.runs()).toBe(2);
  });

  test("a value that is not a list of cookie names and RegExps throws", () => {
    for (const ignoreCookies of ["_ga", [""], ["a=b"], [1]]) {
      expect(() =>
        coalesceRequests({
          ignoreCookies: ignoreCookies as readonly (string | RegExp)[],
        }),
      ).toThrow(/^coalesceRequests\(\): ignoreCookies /);
    }
  });
});
