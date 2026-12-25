/**
 * `POST /operators/lookup` and the `operatorNames` option: who did
 * something, by name. The caller is named by `authenticate`; everyone else
 * by the host's lookup, asked once per lookup for what its cache lacks.
 */
import type {
  OperatorNamesLookup,
  SecurityApiOptions,
} from "../../lib/control/index";
import { afterEach, describe, expect, it } from "bun:test";
import { ConfigError, createTestLogger } from "@bunnery/common";
import {
  OPERATOR_LOOKUP_MAX_IDS,
  ROLE_PERMISSIONS,
  SECURITY_API_PERMISSIONS,
} from "../../lib/control/contract/index";
import { testApi } from "./helpers";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A directory of names, and every call made to it. */
function directory(names: Record<string, string>) {
  const calls: string[][] = [];
  const lookup: OperatorNamesLookup = (ids) => {
    calls.push([...ids]);
    return Object.fromEntries(
      ids.filter((id) => Object.hasOwn(names, id)).map((id) => [id, names[id]]),
    );
  };
  return { calls, lookup };
}

/** A test API, closed after the test. */
function api(options: Partial<SecurityApiOptions> = {}) {
  const test = testApi(options);
  cleanups.push(() => test.api.close());
  return test;
}

/** The names a lookup answered, as `[id, name]` pairs. */
const pairs = (body: { operators: { id: string; name: string | null }[] }) =>
  body.operators.map(({ id, name }) => [id, name]);

describe("operatorNames, checked", () => {
  it("refuses what is neither a lookup nor { lookup }", () => {
    for (const bad of ["names", 1, null, {}, { lookup: "x" }]) {
      expect(() => api({ operatorNames: bad as never })).toThrow(
        "createSecurityApi(): operatorNames must be a function of operator ids, or { lookup, ttl, max }",
      );
    }
    expect(() => api({ operatorNames: 1 as never })).toThrow(ConfigError);
  });

  it("refuses a ttl outside 1s to 24h and a max outside 1 to 100000", () => {
    const lookup = () => ({});
    for (const ttl of ["500ms", "25h"] as const) {
      expect(() => api({ operatorNames: { lookup, ttl } })).toThrow(
        "operatorNames.ttl must be from 1s to 24h",
      );
    }
    for (const max of [0, 1.5, 100_001]) {
      expect(() => api({ operatorNames: { lookup, max } })).toThrow(
        "operatorNames.max must be an integer from 1 to 100000",
      );
    }
  });

  it("takes a lookup, or { lookup, ttl, max }", () => {
    expect(() => api({ operatorNames: () => ({}) })).not.toThrow();
    expect(() =>
      api({ operatorNames: { lookup: () => ({}), ttl: "1m", max: 10 } }),
    ).not.toThrow();
  });
});

describe("operators:read", () => {
  it("is every built-in role's, through viewer", () => {
    expect(SECURITY_API_PERMISSIONS).toContain("operators:read");
    expect(ROLE_PERMISSIONS.viewer).toContain("operators:read");
  });
});

describe("POST /operators/lookup without operatorNames", () => {
  it("names the caller alone, and /meta says names go no further", async () => {
    const { call } = api();
    const found = await call("POST", "/operators/lookup", {
      ids: ["bob", "alice", "bob"],
    });
    expect(found.status).toBe(200);
    expect(pairs(found.body)).toEqual([
      ["bob", null],
      ["alice", "ALICE"],
    ]);
    expect((await call("GET", "/meta")).body.operatorNames).toBe(false);
  });
});

describe("POST /operators/lookup with operatorNames", () => {
  it("names each distinct id in order, asking the host once for the others", async () => {
    const names = directory({ bob: "Bob Okafor", carol: "Carol" });
    const { call } = api({ operatorNames: names.lookup });
    const found = await call("POST", "/operators/lookup", {
      ids: ["carol", "alice", "bob", "carol", "zed"],
    });
    expect(found.status).toBe(200);
    expect(pairs(found.body)).toEqual([
      ["carol", "Carol"],
      ["alice", "ALICE"],
      ["bob", "Bob Okafor"],
      ["zed", null],
    ]);
    // One call, for the ids not the caller's.
    expect(names.calls).toEqual([["carol", "bob", "zed"]]);
    expect((await call("GET", "/meta")).body.operatorNames).toBe(true);
  });

  it("keeps a name, and the lack of one, for its ttl", async () => {
    const names = directory({ bob: "Bob" });
    const { call, clock } = api({
      operatorNames: { lookup: names.lookup, ttl: "1m" },
    });
    const ask = async () =>
      pairs(
        (await call("POST", "/operators/lookup", { ids: ["bob", "zed"] })).body,
      );
    expect(await ask()).toEqual([
      ["bob", "Bob"],
      ["zed", null],
    ]);
    clock.advance(59_000);
    expect(await ask()).toEqual([
      ["bob", "Bob"],
      ["zed", null],
    ]);
    expect(names.calls).toHaveLength(1);
    clock.advance(2_000);
    await ask();
    expect(names.calls).toEqual([
      ["bob", "zed"],
      ["bob", "zed"],
    ]);
  });

  it("drops the least recently used past max", async () => {
    const names = directory({ a: "A", b: "B", c: "C" });
    const { call } = api({ operatorNames: { lookup: names.lookup, max: 2 } });
    const ask = async (...ids: string[]) =>
      await call("POST", "/operators/lookup", { ids });
    await ask("a", "b");
    await ask("a"); // a is now the most recent
    await ask("c"); // b goes
    names.calls.length = 0;
    await ask("a", "b", "c");
    expect(names.calls).toEqual([["b"]]);
  });

  it("shares one call between lookups made at once", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: string[][] = [];
    const { call } = api({
      operatorNames: async (ids) => {
        calls.push([...ids]);
        await gate;
        return { bob: "Bob" };
      },
    });
    const first = call("POST", "/operators/lookup", { ids: ["bob"] });
    const second = call("POST", "/operators/lookup", { ids: ["bob"] });
    // Both requests are in before the host answers.
    for (let i = 0; i < 20 && calls.length === 0; i += 1) await Bun.sleep(1);
    await Bun.sleep(5);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(pairs(a.body)).toEqual([["bob", "Bob"]]);
    expect(pairs(b.body)).toEqual([["bob", "Bob"]]);
    expect(calls).toEqual([["bob"]]);
  });

  it("shows only strings for ids it asked: trimmed, cut at 200, none when empty", async () => {
    const long = "x".repeat(250);
    const { call } = api({
      operatorNames: () =>
        Object.assign(Object.create({ e: "Inherited" }) as object, {
          a: "  Ada  ",
          b: 42,
          c: "   ",
          d: long,
          other: "Not asked",
        }) as unknown as Record<string, string>,
    });
    const found = await call("POST", "/operators/lookup", {
      ids: ["a", "b", "c", "d", "e", "constructor", "__proto__"],
    });
    expect(pairs(found.body)).toEqual([
      ["a", "Ada"],
      ["b", null],
      ["c", null],
      ["d", "x".repeat(200)],
      ["e", null],
      ["constructor", null],
      ["__proto__", null],
    ]);
  });

  it("answers ids when the host's lookup fails, logs it once, and asks again next time", async () => {
    const { logger, events } = createTestLogger();
    let fail = true;
    const { call } = api({
      logger,
      operatorNames: () => {
        if (fail) throw new Error("directory down");
        return { bob: "Bob" };
      },
    });
    const failed = await call("POST", "/operators/lookup", { ids: ["bob"] });
    expect(failed.status).toBe(200);
    expect(pairs(failed.body)).toEqual([["bob", null]]);
    const warned = events.filter((event) => event.level === "warn");
    expect(warned).toHaveLength(1);
    expect(warned[0]?.message).toBe(
      "operatorNames failed: operators are shown by id",
    );
    expect(warned[0]?.error?.message).toBe("directory down");
    fail = false;
    const again = await call("POST", "/operators/lookup", { ids: ["bob"] });
    expect(pairs(again.body)).toEqual([["bob", "Bob"]]);
  });
});

describe("POST /operators/lookup's rules", () => {
  it(`takes 1 to ${OPERATOR_LOOKUP_MAX_IDS} ids of 1 to 200 characters`, async () => {
    const { call } = api({ operatorNames: () => ({}) });
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `op-${i}`);
    expect(
      (
        await call("POST", "/operators/lookup", {
          ids: ids(OPERATOR_LOOKUP_MAX_IDS),
        })
      ).body.operators,
    ).toHaveLength(OPERATOR_LOOKUP_MAX_IDS);
    for (const body of [
      { ids: ids(OPERATOR_LOOKUP_MAX_IDS + 1) },
      { ids: [] },
      { ids: [""] },
      { ids: ["x".repeat(201)] },
      {},
    ]) {
      const refused = await call("POST", "/operators/lookup", body);
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe("invalid_request");
    }
  });

  it("needs operators:read on the scope asked: a viewer has it, an operator with no role does not", async () => {
    const { call } = api({ operatorNames: () => ({ bob: "Bob" }) });
    await call("POST", "/services", { id: "web", name: "Web" });
    await call("POST", "/role-bindings", {
      operator: "vera",
      role: "viewer",
      scope: "service:web",
    });
    const asked = async (op: string, scope?: string) =>
      await call(
        "POST",
        "/operators/lookup",
        { ids: ["bob"], ...(scope === undefined ? {} : { scope }) },
        op,
      );
    expect((await asked("vera", "service:web")).status).toBe(200);
    expect((await asked("vera")).status).toBe(403);
    expect((await asked("nobody", "service:web")).status).toBe(403);
    expect((await asked("alice", "service:nope")).status).toBe(404);
  });

  it("is the host's decision under its own authorize", async () => {
    const asked: string[] = [];
    const { call } = api({
      owners: [],
      authorize: (_operator, permission) => {
        asked.push(permission);
        return permission !== "operators:read";
      },
      operatorNames: () => ({ bob: "Bob" }),
    });
    const refused = await call("POST", "/operators/lookup", { ids: ["bob"] });
    expect(refused.status).toBe(403);
    expect(asked).toContain("operators:read");
  });

  it("is a read: allowed when acting on someone's behalf read-only, and never audited", async () => {
    const { call } = api({
      onBehalfOf: "read-only",
      authenticate: (req) => {
        const id = req.request.headers.get("x-op");
        if (id === null) return null;
        const real = req.request.headers.get("x-real");
        return { id, ...(real === null ? {} : { realActor: { id: real } }) };
      },
      operatorNames: () => ({ bob: "Bob" }),
    });
    const before = (await call("GET", "/audit?limit=200")).body.items.length;
    const found = await call(
      "POST",
      "/operators/lookup",
      { ids: ["bob"] },
      "alice",
      { "x-real": "support" },
    );
    expect(found.status).toBe(200);
    expect(pairs(found.body)).toEqual([["bob", "Bob"]]);
    expect((await call("GET", "/audit?limit=200")).body.items.length).toBe(
      before,
    );
  });
});
