/**
 * The idle timeout: the server signs an inactive operator out, whatever
 * their browser does. A fake clock throughout; the instances' 10 s pass is
 * run by hand (`sweep`).
 */
import type { Operator, SecurityApiOptions } from "../../lib/control/index";
import type { SessionPolicy } from "../../lib/control/contract/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { afterEach, describe, expect, it } from "bun:test";
import { base32Decode, totpCode } from "../../lib/control/audit/breakglass";
import { DEFAULT_SESSION_POLICY, sessionsOf } from "../../lib/control/sessions";
import { memoryStore } from "../../lib/store/index";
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
function host(options: Partial<SecurityApiOptions> = {}) {
  const ended: string[] = [];
  const clock = fakeClock();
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
