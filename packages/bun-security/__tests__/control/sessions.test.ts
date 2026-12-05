/**
 * The idle timeout: the server signs an inactive operator out, whatever
 * their browser does. A fake clock throughout; the instances' 10 s pass is
 * run by hand (`sweep`).
 */
import type { Operator, SecurityApiOptions } from "../../lib/control/index";
import type { SessionPolicy } from "../../lib/control/contract/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { afterEach, describe, expect, it } from "bun:test";
import { parseDuration } from "@kingsleyweb/bun-common";
import { base32Decode, totpCode } from "../../lib/control/audit/breakglass";
import { SessionState } from "../../lib/control/schemas";
import { DEFAULT_SESSION_POLICY, sessionsOf } from "../../lib/control/sessions";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryStore, sqliteStore } from "../../lib/store/index";
import { fakeClock } from "../helpers";
import { testApi } from "./helpers";
import { recorder } from "./liveFixtures";

const MINUTE = 60_000;
const ON: SessionPolicy = { ...DEFAULT_SESSION_POLICY, enabled: true };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** An API whose host ends sessions into `ended`; operators sign in as `x-op`, session `s-<op>`. */
function host(options: Partial<SecurityApiOptions> = {}, clock = fakeClock()) {
  const ended: string[] = [];
  const test = testApi({
    store: memoryStore({ now: clock.now }),
    now: clock.now,
    authenticate: (req) => {
      const headers = req.request.headers;
      const id = headers.get("x-op");
      if (id === null) return null;
      const real = headers.get("x-real");
      return {
        id,
        ...(headers.has("x-no-session") ? {} : { sessionId: `s-${id}` }),
        ...(real === null ? {} : { realActor: { id: real } }),
      };
    },
    sessions: {
      end: (operator: Operator) => {
        ended.push(operator.sessionId!);
      },
    },
    ...options,
  });
  cleanups.push(() => test.api.close());
  const { call } = test;
  return {
    ...test,
    clock,
    ended,
    sweep: async () => await sessionsOf(test.api.plane)!.sweep(),
    /** Saves the setting, as alice unless said otherwise. */
    save: async (
      policy: Partial<SessionPolicy>,
      revision: number | null = null,
      op = "alice",
    ) => {
      const saved = await call(
        "PUT",
        "/session-policy",
        { policy: { ...ON, ...policy }, revision },
        op,
      );
      // Tracked from their next request.
      if (saved.status === 200) await call("GET", "/session", undefined, op);
      return saved;
    },
    session: async (op = "alice") =>
      await call("GET", "/session", undefined, op),
    report: async (kinds: string[], op = "alice") =>
      await call("POST", "/session/activity", { kinds }, op),
  };
}

/** The documents of the sessions. */
async function records(store: SecurityStoreDriver): Promise<string[]> {
  const { items } = await store.list("operatorSession", { limit: 100 });
  return items.map((doc) => doc.id.split(":")[0]);
}

describe("off", () => {
  it("is off by default: nothing is stored, no one is signed out", async () => {
    const t = host();
    expect((await t.session()).body).toEqual({
      operatorId: "alice",
      idle: null,
    });
    t.clock.advance(48 * 60 * MINUTE);
    await t.sweep();
    expect((await t.call("GET", "/services")).status).toBe(200);
    expect((await t.report(["pointer"])).body.idle).toBe(null);
    expect(await records(t.store)).toEqual([]);
    expect(t.ended).toEqual([]);
    expect((await t.call("GET", "/meta")).body.sessions).toBe(true);
    expect((await t.call("GET", "/session-policy")).body).toEqual({
      policy: DEFAULT_SESSION_POLICY,
      revision: null,
      maxIdle: null,
    });
  });

  it("an API without the option behaves as before", async () => {
    const t = host({ sessions: undefined });
    expect((await t.call("GET", "/meta")).body.sessions).toBe(false);
    expect((await t.session()).body.idle).toBe(null);
    expect((await t.save({})).status).toBe(422);
    expect((await t.call("POST", "/session/end")).status).toBe(404);
  });
});

describe("the timeout", () => {
  it("ends a session after 15 minutes without activity, however much it polls", async () => {
    const t = host();
    expect((await t.save({})).status).toBe(200);
    for (let minute = 0; minute < 14; minute++) {
      t.clock.advance(MINUTE);
      expect((await t.call("GET", "/services")).status).toBe(200);
      expect((await t.session()).body.idle.remainingMs).toBe(
        (14 - minute) * MINUTE,
      );
    }
    t.clock.advance(MINUTE);
    const refused = await t.call("GET", "/services");
    expect([refused.status, refused.body.code]).toEqual([
      401,
      "session_expired",
    ]);
    expect(t.ended).toEqual(["s-alice"]);
    // The old cookie stays refused, and the host is not asked again.
    t.clock.advance(60 * MINUTE);
    expect((await t.session()).body.code).toBe("session_expired");
    expect((await t.report(["confirm"])).body.code).toBe("session_expired");
    expect((await t.call("POST", "/bans", {})).status).toBe(401);
    await t.sweep();
    expect(t.ended).toEqual(["s-alice"]);
    expect(await records(t.store)).toEqual(["ended"]);
    const { items } = (
      await t.call(
        "GET",
        "/audit?action=session.expire",
        undefined,
        "alice",
        {},
      )
    ).body;
    expect(items).toBe(undefined); // alice is signed out
    const entries = await t.store.listAudit({
      limit: 5,
      action: "session.expire",
    });
    expect(entries.items.length).toBe(1);
    expect(entries.items[0].entry).toMatchObject({
      target: { kind: "operator", id: "alice" },
      operatorSession: "s-alice",
      timeout: "15m",
    });
  });

  it("reported activity extends it, only of the kinds chosen", async () => {
    const t = host();
    await t.save({ activity: ["keyboard"] });
    t.clock.advance(10 * MINUTE);
    expect((await t.report(["pointer", "scroll", "read"])).body.idle).toEqual({
      state: "active",
      timeoutMs: 15 * MINUTE,
      remainingMs: 5 * MINUTE,
      warnBeforeMs: MINUTE,
      activity: ["keyboard"],
      onExpire: "logout",
      unlockWith: "password",
    });
    expect(
      (await t.report(["pointer", "keyboard"])).body.idle.remainingMs,
    ).toBe(15 * MINUTE);
    // Only the server knows of a change.
    expect((await t.report(["write"])).status).toBe(400);
  });

  it("in the warning, only confirm counts of what is reported", async () => {
    const t = host();
    await t.save({});
    t.clock.advance(14 * MINUTE + 10_000);
    expect(
      (await t.report(["pointer", "keyboard"])).body.idle.remainingMs,
    ).toBe(50_000);
    expect((await t.report(["confirm"])).body.idle.remainingMs).toBe(
      15 * MINUTE,
    );
  });

  it("a change extends it without any report, the warning included; a refused one, a read and a POST that reads do not", async () => {
    const t = host();
    await t.save({});
    t.clock.advance(14 * MINUTE + 30_000);
    const group = { id: "g1", name: "G", parent: null, labels: {} };
    // No CSRF header: perhaps another site's request.
    const forged = await t.app.fetch(`${t.api.basePath}/groups`, {
      method: "POST",
      headers: { "x-op": "alice", "content-type": "application/json" },
      body: JSON.stringify(group),
    });
    expect(forged.status).toBe(403);
    expect((await t.session()).body.idle.remainingMs).toBe(30_000);
    expect((await t.call("POST", "/groups", group)).status).toBe(201);
    expect((await t.session()).body.idle.remainingMs).toBe(15 * MINUTE);
    // Not when `write` is not chosen.
    await t.save({ activity: ["pointer"] }, 1);
    t.clock.advance(MINUTE);
    await t.call("POST", "/groups", { ...group, id: "g2" });
    expect((await t.session()).body.idle.remainingMs).toBe(14 * MINUTE);
  });

  it("the pass ends a session nobody asks about; two instances on one store end it once", async () => {
    const t = host();
    const second = host({ store: t.store, now: t.clock.now });
    await t.save({});
    await t.session("bob");
    t.clock.advance(15 * MINUTE);
    await Promise.all([
      t.sweep(),
      second.sweep(),
      t.session("bob"),
      second.session("bob"),
    ]);
    expect([...t.ended, ...second.ended].sort()).toEqual(["s-alice", "s-bob"]);
    const entries = await t.store.listAudit({
      limit: 9,
      action: "session.expire",
    });
    expect(entries.items.length).toBe(2);
    // Activity on one instance is seen by the other.
    const third = host({ store: t.store, now: t.clock.now });
    await t.session("carol");
    t.clock.advance(10 * MINUTE);
    await third.report(["pointer"], "carol");
    t.clock.advance(10 * MINUTE);
    expect((await t.session("carol")).body.idle.remainingMs).toBe(5 * MINUTE);
  });

  it("a host that cannot end its session is asked again; the API refuses it meanwhile", async () => {
    let fails = 2;
    const tried: string[] = [];
    const t = host({
      sessions: {
        end: (operator) => {
          tried.push(operator.id);
          if (fails-- > 0) throw new Error("down");
        },
      },
    });
    await t.save({});
    t.clock.advance(15 * MINUTE);
    expect((await t.session()).body.code).toBe("session_expired");
    await t.sweep();
    expect(tried.length).toBe(1); // not before 30 s
    for (let pass = 0; pass < 4; pass++) {
      t.clock.advance(30_000);
      await t.sweep();
      expect((await t.session()).body.code).toBe("session_expired");
    }
    expect(tried).toEqual(["alice", "alice", "alice"]);
    expect(await records(t.store)).toEqual(["ended"]);
  });

  it("the request that finds it expired carries the host's cookies away", async () => {
    const t = host({
      sessions: {
        end: (_operator, exchange) => {
          exchange?.res.append("set-cookie", "session=; Max-Age=0");
        },
      },
    });
    await t.save({});
    t.clock.advance(15 * MINUTE);
    const refused = await t.session();
    expect([refused.status, refused.headers.get("set-cookie")]).toEqual([
      401,
      "session=; Max-Age=0",
    ]);
  });

  it("forgets an ended session after 90 days", async () => {
    const t = host();
    await t.save({});
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    const sessions = sessionsOf(t.api.plane)!;
    t.clock.advance(89 * 24 * 60 * MINUTE);
    await sessions.purge();
    expect(await records(t.store)).toEqual(["ended"]);
    t.clock.advance(2 * 24 * 60 * MINUTE);
    await sessions.purge();
    expect(await records(t.store)).toEqual([]);
  });

  it("a caller without a session id is exempt; someone acting on another's behalf is not", async () => {
    const t = host({ onBehalfOf: "read-only" });
    await t.save({});
    const script = { "x-no-session": "1" };
    const acting = { "x-real": "xav" };
    const get = async (headers: Record<string, string>, op: string) =>
      await t.call("GET", "/session", undefined, op, headers);
    expect((await get(script, "bot")).body.idle).toBe(null);
    t.clock.advance(10 * MINUTE);
    expect(
      (
        await t.call(
          "POST",
          "/session/activity",
          { kinds: ["pointer"] },
          "dan",
          acting,
        )
      ).body.idle.remainingMs,
    ).toBe(15 * MINUTE);
    t.clock.advance(15 * MINUTE);
    expect((await get(script, "bot")).status).toBe(200);
    expect((await get(acting, "dan")).body.code).toBe("session_expired");
  });

  it("a live connection closes with 4401 within 10 s, and an open one never extends the session", async () => {
    const t = host();
    await t.save({});
    const client = recorder();
    t.api.live.hub.open({ id: "alice", sessionId: "s-alice" }, client);
    cleanups.push(() => t.api.live.close());
    for (let second = 0; second < 15 * 60; second += 10) {
      t.clock.advance(10_000);
      t.api.live.hub.tick();
      await Bun.sleep(0);
    }
    for (let i = 0; client.closed === undefined && i < 200; i++)
      await Bun.sleep(5);
    expect(client.closed?.code).toBe(4401);
    expect(t.ended).toEqual(["s-alice"]);
    const stream = await t.call("GET", "/live");
    expect([stream.status, stream.body.code]).toEqual([401, "session_expired"]);
  });

  it("a session never counts as idle from before the setting was saved", async () => {
    const t = host();
    await t.save({ timeout: "10h" });
    t.clock.advance(9 * 60 * MINUTE);
    expect((await t.save({ timeout: "5m" }, 1)).status).toBe(200);
    expect((await t.session()).body.idle.remainingMs).toBe(5 * MINUTE);
    expect((await t.session("bob")).status).toBe(200);
  });
});

describe("POST /session/end", () => {
  it("signs out at once, with the request for the host's cookies; also with the setting off", async () => {
    for (const on of [true, false]) {
      const t = host({
        sessions: {
          end: (_operator, exchange) => {
            exchange?.res.append("set-cookie", "session=; Max-Age=0");
          },
        },
      });
      if (on) await t.save({});
      const left = await t.call("POST", "/session/end");
      expect([left.status, left.headers.get("set-cookie")]).toEqual([
        204,
        "session=; Max-Age=0",
      ]);
      expect((await t.session()).status).toBe(on ? 401 : 200);
      // Again, as a UI does to clear cookies after an expiry.
      expect((await t.call("POST", "/session/end")).status).toBe(204);
    }
  });
});

describe("the setting", () => {
  it("needs sessions:write (an admin), and a step-up", async () => {
    const t = host({
      stepUp: { verify: () => false, challenge: () => "/mfa" },
    });
    expect((await t.save({}, null, "vic")).status).toBe(403);
    expect(
      (await t.call("GET", "/session-policy", undefined, "vic")).status,
    ).toBe(403);
    const refused = await t.save({});
    expect([refused.status, refused.body.code]).toEqual([
      401,
      "step_up_required",
    ]);
  });

  it("is saved at the revision read, audited with before and after", async () => {
    const t = host();
    const saved = await t.save({ timeout: "1800s", warnBefore: "2m" });
    expect(saved.body).toEqual({
      policy: { ...ON, timeout: "30m", warnBefore: "2m" },
      revision: 1,
      maxIdle: null,
    });
    const stale = await t.save({ timeout: "5m" });
    expect([stale.status, stale.body.current.revision]).toEqual([409, 1]);
    const audit = await t.store.listAudit({
      limit: 1,
      action: "sessionPolicy.update",
    });
    expect(audit.items[0].entry).toMatchObject({
      before: { enabled: false, timeout: "15m" },
      after: { enabled: true, timeout: "30m" },
    });
  });

  it("refuses what cannot hold", async () => {
    const t = host();
    const status = async (policy: Partial<SessionPolicy>) =>
      (await t.save(policy)).status;
    expect(await status({ timeout: "30s" })).toBe(422);
    expect(await status({ timeout: "25h" })).toBe(422);
    expect(await status({ timeout: "soon" })).toBe(422);
    expect(await status({ timeout: "1m", warnBefore: "31s" })).toBe(422);
    expect(await status({ warnBefore: "5s" })).toBe(422);
    expect(await status({ activity: [] })).toBe(422);
    expect(await status({ onExpire: "lock" })).toBe(422);
    const script = await t.call(
      "PUT",
      "/session-policy",
      { policy: ON, revision: null },
      "alice",
      { "x-no-session": "1" },
    );
    expect(script.status).toBe(422);
    expect((await t.call("GET", "/session-policy")).body.revision).toBe(null);
  });

  it("maxIdle: on from the start at that length; no admin can turn it off or exceed it", async () => {
    const t = host({ sessions: { end: () => {}, maxIdle: "10m" } });
    expect((await t.session()).body.idle.remainingMs).toBe(10 * MINUTE);
    expect((await t.save({ enabled: false })).status).toBe(422);
    expect((await t.save({ timeout: "11m" })).status).toBe(422);
    expect((await t.save({ timeout: "5m" })).status).toBe(200);
    expect((await t.session()).body.idle.remainingMs).toBe(5 * MINUTE);
    // A longer one saved before the ceiling is the ceiling.
    const before = host();
    await before.save({ timeout: "1h", warnBefore: "30m" });
    const after = host({
      store: before.store,
      now: before.clock.now,
      sessions: { end: () => {}, maxIdle: "10m" },
    });
    expect((await after.call("GET", "/session-policy")).body).toMatchObject({
      policy: { timeout: "10m", warnBefore: "5m" },
      maxIdle: "10m",
    });
    for (const maxIdle of ["30s", "25h"] as const)
      expect(() => host({ sessions: { end: () => {}, maxIdle } })).toThrow(
        "from 1m to 24h",
      );
    expect(() => host({ sessions: {} as never })).toThrow("sessions.end");
  });

  it("GET /session says how long the timeout is, the ceiling applied, and nothing while off", async () => {
    const t = host();
    // Off: no idle object, so no length either.
    expect((await t.session()).body).toEqual({
      operatorId: "alice",
      idle: null,
    });
    await t.save({ timeout: "20m" });
    t.clock.advance(12 * MINUTE);
    // remainingMs runs down; timeoutMs stays the setting's length.
    const asked = (await t.session()).body.idle;
    expect([asked.timeoutMs, asked.remainingMs]).toEqual([
      20 * MINUTE,
      8 * MINUTE,
    ]);
    const reported = (await t.report(["pointer"])).body.idle;
    expect([reported.timeoutMs, reported.remainingMs]).toEqual([
      20 * MINUTE,
      20 * MINUTE,
    ]);
    // A changed setting is the new length at once.
    await t.save({ timeout: "5m" }, 1);
    expect((await t.session()).body.idle.timeoutMs).toBe(5 * MINUTE);
    // The host's ceiling: a longer setting saved before it reads as the ceiling.
    const capped = host({
      store: t.store,
      now: t.clock.now,
      sessions: { end: () => {}, maxIdle: "3m" },
    });
    expect((await capped.session()).body.idle.timeoutMs).toBe(3 * MINUTE);
    // Turned off again: gone.
    await t.save({ enabled: false }, 2);
    expect((await t.session()).body.idle).toBe(null);
  });

  it("the documents and the answer's schema require timeoutMs on an idle session", async () => {
    const t = host();
    const openapi = (await t.call("GET", "/openapi.json")).body;
    const answer =
      openapi.paths["/session"].get.responses["200"].content["application/json"]
        .schema;
    const resolve = (schema: Record<string, any>): Record<string, any> =>
      typeof schema.$ref === "string"
        ? resolve(
            openapi.components.schemas[
              schema.$ref.split("/").at(-1)!
            ] as Record<string, any>,
          )
        : schema;
    const idle = resolve(resolve(answer).properties.idle);
    const object = (idle.anyOf ?? idle.oneOf ?? [idle]).find(
      (option: Record<string, any>) => resolve(option).type === "object",
    );
    expect(resolve(object).required).toContain("timeoutMs");
    expect(resolve(object).properties.timeoutMs.type).toBe("integer");
    // The negative control: an answer without it fails the route's schema.
    const valid = {
      operatorId: "alice",
      idle: {
        state: "active",
        timeoutMs: 15 * MINUTE,
        remainingMs: 15 * MINUTE,
        warnBeforeMs: MINUTE,
        activity: ["pointer"],
        onExpire: "logout",
        unlockWith: "password",
      },
    };
    const issues = async (value: unknown) => {
      const result = await SessionState["~standard"].validate(value);
      return result.issues?.map((issue) => issue.path) ?? [];
    };
    expect(await issues(valid)).toEqual([]);
    const { timeoutMs: _dropped, ...without } = valid.idle;
    expect(await issues({ ...valid, idle: without })).toEqual([
      ["idle", "timeoutMs"],
    ]);
  });

  it("under two-person approvals it always waits for a second operator, step-up or not", async () => {
    const t = host({
      approvals: "two-person",
      owners: ["alice", "bob"],
      stepUp: { verify: () => true, challenge: () => "/mfa" },
    });
    const opened = await t.save({ timeout: "20m" });
    expect([opened.status, opened.body.action]).toEqual([
      202,
      "sessionPolicy.update",
    ]);
    expect((await t.session()).body.idle).toBe(null);
    const decide = async (op: string) =>
      await t.call(
        "POST",
        `/approvals/${opened.body.id}/approve`,
        { revision: 1 },
        op,
      );
    expect((await decide("alice")).body.code).toBe("self_approval");
    expect((await decide("bob")).status).toBe(200);
    expect((await t.session()).body.idle.remainingMs).toBe(20 * MINUTE);
  });
});

it("break-glass: saves at once, follows the timeout, and its ended token is refused, the setting off or on", async () => {
  const totpSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const t = host({
    approvals: "two-person",
    breakGlass: {
      passwordHash: await Bun.password.hash("pw", {
        algorithm: "argon2id",
        memoryCost: 4096,
        timeCost: 1,
      }),
      totpSecret,
    },
  });
  const signIn = async () => {
    t.clock.advance(MINUTE);
    const code = totpCode(
      base32Decode(totpSecret),
      Math.floor(t.clock.now() / 30_000),
    );
    const { token, header } = (
      await t.call(
        "POST",
        "/break-glass/session",
        { password: "pw", code },
        null,
      )
    ).body;
    return async (method: string, path: string, body?: unknown) =>
      await t.call(method, path, body, null, { [header]: token });
  };
  const first = await signIn();
  expect((await first("POST", "/session/end")).status).toBe(204);
  expect((await first("GET", "/services")).body.code).toBe("session_expired");
  const second = await signIn();
  expect((await second("GET", "/services")).status).toBe(200);
  expect(
    (
      await second("PUT", "/session-policy", {
        policy: { ...ON, timeout: "5m" },
        revision: null,
      })
    ).status,
  ).toBe(200);
  expect((await second("GET", "/services")).status).toBe(200);
  t.clock.advance(5 * MINUTE);
  expect((await second("GET", "/services")).body.code).toBe("session_expired");
  expect(t.ended).toEqual([]);
});

describe("locking (onExpire: lock)", () => {
  /** A host that can check an unlock: password `pw`, code `123456` (accepted twice, as better-auth does). */
  function lockHost(
    options: Partial<SecurityApiOptions> = {},
    has: (operator: Operator) => readonly ("password" | "totp")[] = () => [
      "password",
      "totp",
    ],
    clock = fakeClock(),
  ) {
    const verified: { op: string; given: object }[] = [];
    const ended: string[] = [];
    const t = host(
      {
        sessions: {
          end: (operator) => {
            ended.push(operator.sessionId!);
          },
          factors: has,
          verify: async (_req, operator, given) => {
            verified.push({ op: operator.id, given });
            await Bun.sleep(1);
            return (
              (given.password === undefined || given.password === "pw") &&
              (given.code === undefined || given.code === "123456")
            );
          },
        },
        ...options,
      },
      clock,
    );
    return {
      ...t,
      ended,
      verified,
      unlock: async (given: object, op = "alice") =>
        await t.call("POST", "/session/unlock", given, op),
      /** Saves a locking setting, then lets alice's time run out. */
      lockAlice: async (policy: Partial<SessionPolicy> = {}) => {
        expect((await t.save({ onExpire: "lock", ...policy })).status).toBe(
          200,
        );
        t.clock.advance(parseDuration(policy.timeout ?? "15m")!);
        return await t.call("GET", "/services");
      },
    };
  }

  /** The audit entries of `action`. */
  async function audited(store: SecurityStoreDriver, action: string) {
    return (await store.listAudit({ limit: 20, action })).items.map(
      (item) => item.entry as Record<string, unknown>,
    );
  }

  it("locks a session whose browser asks about it: every request is refused, the page's own session routes answer, the password opens it", async () => {
    const t = lockHost();
    const refused = await t.lockAlice();
    expect([refused.status, refused.body.code]).toEqual([
      401,
      "session_locked",
    ]);
    expect(t.ended).toEqual([]);
    expect((await t.session()).body).toEqual({
      operatorId: "alice",
      idle: {
        state: "locked",
        timeoutMs: 15 * MINUTE,
        remainingMs: 0,
        warnBeforeMs: MINUTE,
        activity: DEFAULT_SESSION_POLICY.activity,
        onExpire: "lock",
        unlockWith: "password",
      },
    });
    expect((await t.report(["confirm"])).body.code).toBe("session_locked");
    expect((await t.call("POST", "/bans", {})).body.code).toBe(
      "session_locked",
    );
    // The pass leaves it locked, however long.
    t.clock.advance(24 * 60 * MINUTE);
    await t.sweep();
    expect((await t.session()).body.idle.state).toBe("locked");
    const opened = await t.unlock({ password: "pw" });
    expect([opened.status, opened.body.idle]).toEqual([
      200,
      expect.objectContaining({ state: "active", remainingMs: 15 * MINUTE }),
    ]);
    expect(t.verified).toEqual([{ op: "alice", given: { password: "pw" } }]);
    expect((await t.call("GET", "/services")).status).toBe(200);
    // Another tab unlocking too is answered as it is, nothing checked.
    expect((await t.unlock({ password: "nope" })).body.idle.state).toBe(
      "active",
    );
    expect(t.verified.length).toBe(1);
    expect(
      (await audited(t.store, "session.lock")).map((entry) => entry.target),
    ).toEqual([{ kind: "operator", id: "alice" }]);
    expect(await audited(t.store, "session.unlock")).toEqual([
      expect.objectContaining({
        target: { kind: "operator", id: "alice" },
        operatorSession: "s-alice",
        actor: expect.objectContaining({ id: "alice" }),
      }),
    ]);
    expect(await audited(t.store, "session.expire")).toEqual([]);
    // It locks again after the next 15 minutes.
    t.clock.advance(15 * MINUTE);
    expect((await t.call("GET", "/services")).body.code).toBe("session_locked");
  });

  it("an older UI, which never asks about its session, is signed out, not locked", async () => {
    const t = lockHost();
    await t.save({ onExpire: "lock" });
    expect((await t.call("GET", "/meta", undefined, "bob")).status).toBe(200);
    t.clock.advance(15 * MINUTE);
    const refused = await t.call("GET", "/meta", undefined, "bob");
    expect(refused.body.code).toBe("session_expired");
    expect(t.ended).toEqual(["s-bob"]);
    // A UI that asks from then on is too late: signed out stays signed out.
    expect((await t.session("bob")).body.code).toBe("session_expired");
  });

  it("a wrong try answers 422 with the tries left, and the fifth signs out", async () => {
    const t = lockHost();
    await t.lockAlice();
    for (const left of [4, 3, 2, 1]) {
      const wrong = await t.unlock({ password: "guess" });
      expect([wrong.status, wrong.body.code, wrong.body.attemptsLeft]).toEqual([
        422,
        "unlock_failed",
        left,
      ]);
    }
    const last = await t.unlock({ password: "guess" });
    expect([last.status, last.body.code]).toEqual([401, "session_expired"]);
    expect(t.ended).toEqual(["s-alice"]);
    // The right password is too late.
    expect((await t.unlock({ password: "pw" })).body.code).toBe(
      "session_expired",
    );
    expect(t.verified.length).toBe(5);
    expect(
      (await audited(t.store, "session.unlockFailed")).map(
        (entry) => entry.attemptsLeft,
      ),
    ).toEqual([4, 3, 2, 1, 0]);
    expect(await records(t.store)).toEqual(["ended"]);
  });

  it("a right try resets the count", async () => {
    const t = lockHost();
    await t.lockAlice();
    for (let i = 0; i < 4; i++) await t.unlock({ password: "guess" });
    expect((await t.unlock({ password: "pw" })).status).toBe(200);
    t.clock.advance(15 * MINUTE);
    expect((await t.session()).body.idle.state).toBe("locked");
    expect((await t.unlock({ password: "guess" })).body.attemptsLeft).toBe(4);
  });

  for (const engine of ["memory", "sqlite"] as const) {
    it(`parallel wrong tries on two instances are still five (${engine})`, async () => {
      const clock = fakeClock();
      const dir = mkdtempSync(join(tmpdir(), "bun-security-sessions-"));
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      // Two instances: on SQLite each with a connection of its own.
      const store = (): SecurityStoreDriver => {
        if (engine === "memory") return memoryStore({ now: clock.now });
        const opened = sqliteStore({
          path: join(dir, "sessions.sqlite"),
          now: clock.now,
        });
        cleanups.unshift(() => void opened.close());
        return opened;
      };
      const t = lockHost({ store: store() }, undefined, clock);
      const second = lockHost(
        { store: engine === "memory" ? t.store : store() },
        undefined,
        clock,
      );
      await t.lockAlice();
      const answers = await Promise.all(
        Array.from(
          { length: 16 },
          async (_, i) =>
            await (i % 2 === 0 ? t : second).unlock({
              password: `guess-${i}`,
            }),
        ),
      );
      expect([...t.verified, ...second.verified].length).toBe(5);
      const codes = answers.map((answer) => answer.body.code);
      expect(codes.filter((code) => code === "unlock_failed").length).toBe(4);
      expect(codes.filter((code) => code === "session_expired").length).toBe(
        12,
      );
      expect([...t.ended, ...second.ended]).toEqual(["s-alice"]);
      expect((await t.unlock({ password: "pw" })).body.code).toBe(
        "session_expired",
      );
    });
  }

  it("an authenticator code unlocks once: the same code again is a wrong try", async () => {
    const t = lockHost();
    await t.lockAlice({ unlockWith: "totp", timeout: "1m", warnBefore: "10s" });
    await t.session("bob");
    expect((await t.unlock({ code: "123456" })).status).toBe(200);
    t.clock.advance(MINUTE);
    const again = await t.unlock({ code: "123456" });
    expect([again.status, again.body.code, again.body.attemptsLeft]).toEqual([
      422,
      "unlock_failed",
      4,
    ]);
    // Never even asked: the host would have taken it twice.
    expect(t.verified).toEqual([{ op: "alice", given: { code: "123456" } }]);
    // Used per operator: bob's code is his own.
    expect((await t.session("bob")).body.idle.state).toBe("locked");
    expect((await t.unlock({ code: "123456" }, "bob")).status).toBe(200);
  });

  it("password and code: both are needed, a missing one is not a try, and a wrong one does not say which", async () => {
    const t = lockHost();
    await t.lockAlice({ unlockWith: "password+totp" });
    const missing = await t.unlock({ password: "pw" });
    expect([missing.status, missing.body.code, missing.body.detail]).toEqual([
      422,
      "invalid_request",
      "unlocking this session needs code",
    ]);
    expect((await t.unlock({ code: "12x456" })).status).toBe(400);
    const wrong = await t.unlock({ password: "guess", code: "654321" });
    expect([wrong.body.attemptsLeft, wrong.body.detail]).toEqual([
      4,
      "the password or the code did not match",
    ]);
    const right = await t.unlock({
      password: "pw",
      code: "123456",
    });
    expect(right.status).toBe(200);
    expect(t.verified.at(-1)?.given).toEqual({
      password: "pw",
      code: "123456",
    });
  });

  it("is signed out instead: without what unlocks it, when the host cannot say, when acting for someone", async () => {
    // alice has no authenticator; bob's host lookup fails.
    const t = lockHost({ onBehalfOf: "read-only" }, (operator) => {
      if (operator.id === "bob") throw new Error("down");
      return operator.id === "alice" ? ["password"] : ["password", "totp"];
    });
    await t.save({ onExpire: "lock", unlockWith: "totp" });
    for (const op of ["bob", "carol"]) await t.session(op);
    await t.call("GET", "/session", undefined, "dan", { "x-real": "xav" });
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    expect(t.ended.sort()).toEqual(["s-alice", "s-bob", "s-dan"]);
    expect((await t.session("carol")).body.idle.state).toBe("locked");
  });

  it("break-glass never locks: its token is refused at the end", async () => {
    const totpSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const t = lockHost({
      breakGlass: {
        passwordHash: await Bun.password.hash("pw", {
          algorithm: "argon2id",
          memoryCost: 4096,
          timeCost: 1,
        }),
        totpSecret,
      },
    });
    // Under its 15-minute lifetime.
    await t.save({ onExpire: "lock", timeout: "5m" });
    const code = totpCode(
      base32Decode(totpSecret),
      Math.floor(t.clock.now() / 30_000),
    );
    const { token, header } = (
      await t.call(
        "POST",
        "/break-glass/session",
        { password: "pw", code },
        null,
      )
    ).body;
    const as = async (method: string, path: string, body?: unknown) =>
      await t.call(method, path, body, null, { [header]: token });
    expect((await as("GET", "/session")).body.idle.state).toBe("active");
    t.clock.advance(5 * MINUTE);
    expect((await as("GET", "/session")).body.code).toBe("session_expired");
    expect(
      (await as("POST", "/session/unlock", { password: "pw" })).status,
    ).toBe(401);
    expect(t.verified).toEqual([]);
    expect(await audited(t.store, "session.lock")).toEqual([]);
  });

  it("the pass locks a session nobody asks about, and closes its live connection with 4401", async () => {
    const t = lockHost();
    await t.save({ onExpire: "lock" });
    const client = recorder();
    t.api.live.hub.open({ id: "alice", sessionId: "s-alice" }, client);
    cleanups.push(() => t.api.live.close());
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    expect((await t.session()).body.idle.state).toBe("locked");
    t.api.live.hub.tick();
    for (let i = 0; client.closed === undefined && i < 200; i++)
      await Bun.sleep(5);
    expect(client.closed).toEqual({
      code: 4401,
      reason: "the session is locked",
    });
    const stream = await t.call("GET", "/live");
    expect([stream.status, stream.body.code]).toEqual([401, "session_locked"]);
  });

  it("POST /session/end signs a locked session out, the host's included", async () => {
    const t = lockHost();
    await t.lockAlice();
    expect((await t.call("POST", "/session/end")).status).toBe(204);
    expect(t.ended).toEqual(["s-alice"]);
    expect((await t.session()).body.code).toBe("session_expired");
  });

  it("an unlock needs the CSRF header", async () => {
    const t = lockHost();
    await t.lockAlice();
    const forged = await t.app.fetch(`${t.api.basePath}/session/unlock`, {
      method: "POST",
      headers: { "x-op": "alice", "content-type": "application/json" },
      body: JSON.stringify({ password: "pw" }),
    });
    expect(forged.status).toBe(403);
    expect(t.verified).toEqual([]);
  });

  it("a session locked for 90 days is signed out, so its cookie never comes back", async () => {
    const t = lockHost();
    await t.lockAlice();
    const sessions = sessionsOf(t.api.plane)!;
    t.clock.advance(89 * 24 * 60 * MINUTE);
    await sessions.purge();
    expect(t.ended).toEqual([]);
    t.clock.advance(2 * 24 * 60 * MINUTE);
    await sessions.purge();
    expect(t.ended).toEqual(["s-alice"]);
    expect(await records(t.store)).toEqual(["ended"]);
    expect((await t.session()).body.code).toBe("session_expired");
  });

  it("the setting: lock needs both hooks, and a host gives both or neither", async () => {
    const t = lockHost();
    expect((await t.save({ onExpire: "lock" })).status).toBe(200);
    const without = host();
    const refused = await without.save({ onExpire: "lock" });
    expect([refused.status, refused.body.detail]).toEqual([
      422,
      'this server cannot check an unlock: set `sessions.factors` and `sessions.verify`, or choose "logout"',
    ]);
    expect(() =>
      host({ sessions: { end: () => {}, factors: () => ["password"] } }),
    ).toThrow("go together");
    expect(() =>
      host({ sessions: { end: () => {}, verify: () => true } }),
    ).toThrow("go together");
  });

  it("a session whose setting turns to logout keeps its lock until unlocked", async () => {
    const t = lockHost({ owners: ["alice", "bob"] });
    await t.lockAlice();
    await t.save({ onExpire: "logout" }, 1, "bob");
    expect((await t.session()).body.idle).toMatchObject({
      state: "locked",
      onExpire: "logout",
    });
    expect((await t.unlock({ password: "pw" })).status).toBe(200);
  });
});
