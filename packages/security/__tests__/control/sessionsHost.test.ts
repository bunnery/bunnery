/**
 * The idle timeout from the host's side: its own default setting
 * (`sessions.policy`), the per-operator `totp-or-password` unlock, and
 * `api.sessions` for the host's own routes. A fake clock throughout; the
 * instances' 10 s pass is run by hand (`sweep`).
 */
import type {
  Operator,
  OperatorSessionsOptions,
  SecurityApiOptions,
  SessionCheck,
} from "../../lib/control/index";
import type { SessionPolicy } from "../../lib/control/contract/index";
import type { BunRequest, BunResponse } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { ConfigError } from "@bunnery/common";
import { SessionState } from "../../lib/control/schemas";
import { sessionsOf } from "../../lib/control/sessions";
import { memoryStore } from "../../lib/store/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { fakeClock } from "../helpers";
import type { FakeClock } from "../helpers";
import { testApi } from "./helpers";

const MINUTE = 60_000;

/** What the test's host routes answer: a session check, a problem, or `{ ok }`. */
type HostAnswer = Partial<SessionCheck> & {
  readonly code?: string;
  readonly status?: number;
  readonly ok?: boolean;
  readonly error?: string;
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Who has an authenticator: alice does, bob does not, carol has nothing to unlock with. */
const FACTORS: Record<string, readonly ("password" | "totp")[]> = {
  alice: ["password", "totp"],
  bob: ["password"],
  carol: [],
};

/**
 * An API whose operators sign in as `x-op` with session `s-<op>`, whose
 * host checks an unlock (password `pw`, code `123456`) and records the
 * sessions it ends, and which serves two host routes: `GET /host/data`
 * (refused while locked or expired, through `api.sessions.check`) and
 * `POST /host/data` (a change, reported as `write`).
 */
function host(
  options: Partial<SecurityApiOptions> = {},
  sessions: Partial<OperatorSessionsOptions> = {},
  shared?: { readonly store: SecurityStoreDriver; readonly clock: FakeClock },
) {
  const clock = shared?.clock ?? fakeClock();
  const ended: string[] = [];
  const verified: { op: string; given: object }[] = [];
  const test = testApi({
    store: shared?.store ?? memoryStore({ now: clock.now }),
    now: clock.now,
    owners: ["alice", "bob", "carol"],
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id, sessionId: `s-${id}` };
    },
    sessions: {
      end: (operator: Operator) => {
        ended.push(operator.sessionId!);
      },
      factors: (operator) => FACTORS[operator.id] ?? ["password"],
      verify: (_req, operator, given) => {
        verified.push({ op: operator.id, given });
        return (
          (given.password === undefined || given.password === "pw") &&
          (given.code === undefined || given.code === "123456")
        );
      },
      ...sessions,
    },
    ...options,
  });
  cleanups.push(() => test.api.close());
  const checks: SessionCheck[] = [];
  const guard = async (req: BunRequest, res: BunResponse) => {
    const found = await test.api.sessions.check(req, res);
    checks.push(found);
    return found;
  };
  test.app.get("/host/data", async (req, res) => {
    const found = await guard(req, res);
    if (found.problem !== null) {
      res.status(found.problem.status).json(found.problem);
      return;
    }
    res.json({ ok: true });
  });
  test.app.post("/host/data", async (req, res) => {
    const found = await guard(req, res);
    if (found.problem !== null) {
      res.status(found.problem.status).json(found.problem);
      return;
    }
    res.json(await test.api.sessions.activity(req, ["write"], res));
  });
  const hostCall = async (method: "GET" | "POST", op: string | null) => {
    const response = await test.app.fetch("/host/data", {
      method,
      headers: op === null ? {} : { "x-op": op },
    });
    return {
      status: response.status,
      body: (await response.json()) as HostAnswer,
    };
  };
  return {
    ...test,
    clock,
    ended,
    verified,
    checks,
    hostCall,
    sweep: async () => await sessionsOf(test.api.plane)!.sweep(),
    save: async (policy: Partial<SessionPolicy>, revision: number | null) =>
      await test.call(
        "PUT",
        "/session-policy",
        {
          policy: {
            ...(await test.call("GET", "/session-policy")).body.policy,
            ...policy,
          },
          revision,
        },
        "alice",
      ),
    session: async (op = "alice") =>
      await test.call("GET", "/session", undefined, op),
    unlock: async (given: object, op = "alice") =>
      await test.call("POST", "/session/unlock", given, op),
  };
}

/** Whether `value` is a `GET /session` answer by its schema. */
async function valid(value: unknown): Promise<boolean> {
  const result = await SessionState["~standard"].validate(value);
  return result.issues === undefined;
}

/** A `createSecurityApi` with `policy` as the host's default, for what it refuses. */
function withPolicy(
  policy: unknown,
  sessions: Partial<OperatorSessionsOptions> = {},
) {
  return () =>
    host(
      {},
      {
        factors: undefined,
        verify: undefined,
        policy: policy as Partial<SessionPolicy>,
        ...sessions,
      },
    );
}

describe("the host's default setting (sessions.policy)", () => {
  it("is in force from the start: lock with the authenticator or the password, at 5 minutes", async () => {
    const t = host(
      {},
      {
        policy: {
          enabled: true,
          timeout: "5m",
          onExpire: "lock",
          unlockWith: "totp-or-password",
        },
      },
    );
    expect((await t.call("GET", "/session-policy")).body).toEqual({
      policy: {
        enabled: true,
        timeout: "5m",
        warnBefore: "1m",
        activity: ["pointer", "keyboard", "navigation", "write"],
        onExpire: "lock",
        unlockWith: "totp-or-password",
      },
      revision: null,
      maxIdle: null,
    });
    expect((await t.session()).body.idle).toMatchObject({
      state: "active",
      timeoutMs: 5 * MINUTE,
      unlockWith: "totp",
    });
    t.clock.advance(5 * MINUTE);
    expect((await t.session()).body.idle.state).toBe("locked");
    expect(t.ended).toEqual([]);
  });

  it("an admin's saved setting replaces it", async () => {
    const t = host({}, { policy: { enabled: true, onExpire: "lock" } });
    const saved = await t.save({ timeout: "30m", onExpire: "logout" }, null);
    expect(saved.status).toBe(200);
    expect(saved.body.policy).toMatchObject({
      timeout: "30m",
      onExpire: "logout",
    });
    await t.session();
    t.clock.advance(30 * MINUTE);
    await t.sweep();
    expect(t.ended).toEqual(["s-alice"]);
  });

  it("with maxIdle it is on, its timeout defaults to the ceiling, and its warning fits", async () => {
    const t = host({}, { maxIdle: "1m", policy: { onExpire: "lock" } });
    expect((await t.call("GET", "/session-policy")).body.policy).toMatchObject({
      enabled: true,
      timeout: "1m",
      warnBefore: "30s",
      onExpire: "lock",
    });
  });

  it("without it the default stays: off", async () => {
    const t = host();
    expect((await t.call("GET", "/session-policy")).body.policy).toMatchObject({
      enabled: false,
      onExpire: "logout",
      unlockWith: "password",
    });
    expect((await t.session()).body.idle).toBe(null);
  });

  it("is checked at start-up as a saved one is", () => {
    // Lock without a way to check an unlock: refused, then accepted with one.
    expect(withPolicy({ enabled: true, onExpire: "lock" })).toThrow(
      'createSecurityApi(): sessions.policy: this server cannot check an unlock: set `sessions.factors` and `sessions.verify`, or choose "logout"',
    );
    expect(withPolicy({ enabled: true, onExpire: "lock" })).toThrow(
      ConfigError,
    );
    expect(
      withPolicy(
        { enabled: true, onExpire: "lock" },
        { factors: () => ["password"], verify: () => true },
      ),
    ).not.toThrow();
    expect(withPolicy({ timeout: "30s" })).toThrow(
      "timeout must be a duration from 1m to 24h",
    );
    expect(withPolicy({ timeout: "10m", warnBefore: "6m" })).toThrow(
      "warnBefore must be from 10s to half the timeout",
    );
    expect(withPolicy({ unlockWith: "sms" })).toThrow(
      'unlockWith must be "password", "totp", "password+totp" or "totp-or-password"',
    );
    expect(withPolicy({ onExpire: "close" })).toThrow(
      'onExpire must be "logout" or "lock"',
    );
    expect(withPolicy({ activity: ["confirm"] })).toThrow(
      "activity must list kinds",
    );
    expect(withPolicy({ activity: [] })).toThrow(
      "choose at least one kind of activity",
    );
    expect(withPolicy({ enabled: "yes" })).toThrow(
      "enabled must be true or false",
    );
    expect(withPolicy({ timeout: 5 })).toThrow(ConfigError);
    expect(withPolicy({ timeout: 5 })).toThrow(
      "timeout and warnBefore must be durations, such as 15m",
    );
    expect(withPolicy({ warnBefore: null })).toThrow(
      "timeout and warnBefore must be durations, such as 15m",
    );
    expect(withPolicy({ timeout: "15m" }, { maxIdle: "10m" })).toThrow(
      "this server allows a timeout of at most 10m",
    );
    expect(withPolicy({ enabled: false }, { maxIdle: "10m" })).toThrow(
      "this server requires a timeout of at most 10m",
    );
    expect(withPolicy("lock")).toThrow("sessions.policy must be an object");
    expect(withPolicy(["lock"])).toThrow("sessions.policy must be an object");
  });
});

describe("unlockWith: totp-or-password", () => {
  /** An API locking at 15 minutes with `totp-or-password`, alice, bob and carol signed in. */
  async function locked() {
    const t = host(
      {},
      {
        policy: {
          enabled: true,
          onExpire: "lock",
          unlockWith: "totp-or-password",
        },
      },
    );
    for (const op of ["alice", "bob", "carol"]) await t.session(op);
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    return t;
  }

  it("tells each operator the factor that is theirs, open and locked", async () => {
    const t = host(
      {},
      {
        policy: {
          enabled: true,
          onExpire: "lock",
          unlockWith: "totp-or-password",
        },
      },
    );
    expect((await t.session("alice")).body.idle.unlockWith).toBe("totp");
    expect((await t.session("bob")).body.idle.unlockWith).toBe("password");
    const report = await t.call(
      "POST",
      "/session/activity",
      { kinds: ["pointer"] },
      "bob",
    );
    expect(report.body.idle.unlockWith).toBe("password");
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    for (const [op, factor] of [
      ["alice", "totp"],
      ["bob", "password"],
    ] as const) {
      const state = (await t.session(op)).body;
      expect(state.idle).toMatchObject({ state: "locked", unlockWith: factor });
      // The answer's own schema holds only what is resolved.
      expect(await valid(state)).toBe(true);
    }
    expect(
      await valid({
        operatorId: "alice",
        idle: {
          ...(await t.session("alice")).body.idle,
          unlockWith: "totp-or-password",
        },
      }),
    ).toBe(false);
  });

  it("an operator with an authenticator unlocks with its code; their password is a wrong try, counted", async () => {
    const t = await locked();
    const password = await t.unlock({ password: "pw" });
    expect([
      password.status,
      password.body.code,
      password.body.attemptsLeft,
      password.body.detail,
    ]).toEqual([
      422,
      "unlock_failed",
      4,
      "the code did not match, or was already used",
    ]);
    // Never even asked: the password is not what unlocks alice.
    expect(t.verified).toEqual([]);
    expect((await t.session()).body.idle.state).toBe("locked");
    const code = await t.unlock({ code: "123456" });
    expect([code.status, code.body.idle.state]).toEqual([200, "active"]);
    expect(t.verified).toEqual([{ op: "alice", given: { code: "123456" } }]);
  });

  it("an operator without one unlocks with the password; a code is a wrong try, counted", async () => {
    const t = await locked();
    const code = await t.unlock({ code: "123456" }, "bob");
    expect([code.status, code.body.code, code.body.attemptsLeft]).toEqual([
      422,
      "unlock_failed",
      4,
    ]);
    expect(t.verified).toEqual([]);
    const wrong = await t.unlock({ password: "guess" }, "bob");
    expect([wrong.body.attemptsLeft, wrong.body.detail]).toEqual([
      3,
      "the password did not match",
    ]);
    const right = await t.unlock({ password: "pw" }, "bob");
    expect([right.status, right.body.idle.unlockWith]).toEqual([
      200,
      "password",
    ]);
  });

  it("five tries of the other factor sign out, as wrong ones do", async () => {
    const t = await locked();
    for (let left = 4; left > 0; left--)
      expect((await t.unlock({ password: "pw" })).body.attemptsLeft).toBe(left);
    const last = await t.unlock({ password: "pw" });
    expect([last.status, last.body.code]).toEqual([401, "session_expired"]);
    expect(t.ended).toContain("s-alice");
  });

  it("nothing given is not a try, and names the operator's factor", async () => {
    const t = await locked();
    const none = await t.unlock({});
    expect([none.status, none.body.code, none.body.detail]).toEqual([
      422,
      "invalid_request",
      "unlocking this session needs code",
    ]);
    const bob = await t.unlock({}, "bob");
    expect(bob.body.detail).toBe("unlocking this session needs password");
    // Not counted: five wrong tries remain.
    expect((await t.unlock({ code: "654321" })).body.attemptsLeft).toBe(4);
  });

  it("someone with neither is signed out instead of locked", async () => {
    const t = await locked();
    expect(t.ended).toEqual(["s-carol"]);
    expect((await t.session("carol")).body.code).toBe("session_expired");
  });

  it("keeps the factor it locked with when the host's answer changes", async () => {
    const t = await locked();
    FACTORS.alice = ["password"];
    try {
      expect((await t.session()).body.idle.unlockWith).toBe("totp");
      expect((await t.unlock({ password: "pw" })).status).toBe(422);
      expect((await t.unlock({ code: "123456" })).status).toBe(200);
    } finally {
      FACTORS.alice = ["password", "totp"];
    }
  });

  it("an admin can choose it, and the fixed factors behave as before", async () => {
    const t = host();
    const saved = await t.save(
      { enabled: true, onExpire: "lock", unlockWith: "totp-or-password" },
      null,
    );
    expect([saved.status, saved.body.policy.unlockWith]).toEqual([
      200,
      "totp-or-password",
    ]);
    const fixed = await t.save({ unlockWith: "totp" }, 1);
    expect(fixed.status).toBe(200);
    // Under plain totp bob, without an authenticator, is signed out.
    await t.session("bob");
    await t.session("alice");
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    expect(t.ended).toEqual(["s-bob"]);
    expect((await t.session("alice")).body.idle.state).toBe("locked");
  });
});

describe("api.sessions: the host's own routes", () => {
  /** An API whose timeout is on at 15 minutes, signing out (or locking with `lock`). */
  function on(lock = false, shared?: Parameters<typeof host>[2]) {
    return host(
      {},
      {
        policy: {
          enabled: true,
          onExpire: lock ? "lock" : "logout",
          unlockWith: "totp-or-password",
        },
      },
      shared,
    );
  }

  it("untracked: the setting off, nobody signed in, no session id, no sessions option", async () => {
    const off = host();
    expect((await off.hostCall("GET", "alice")).status).toBe(200);
    expect(off.checks.at(-1)).toMatchObject({
      state: "untracked",
      operator: { id: "alice" },
      problem: null,
    });
    const t = on();
    expect((await t.hostCall("GET", null)).status).toBe(200);
    expect(t.checks.at(-1)).toEqual({
      state: "untracked",
      operator: null,
      remainingMs: null,
      unlockWith: null,
      problem: null,
    });
    const without = host({}, { policy: undefined });
    const plain = testApi({ logger: () => {} });
    cleanups.push(() => plain.api.close());
    plain.app.get("/x", async (req, res) => {
      res.json(await plain.api.sessions.check(req, res));
    });
    const answer = await plain.app.fetch("/x", {
      headers: { "x-op": "alice" },
    });
    expect(((await answer.json()) as HostAnswer).state).toBe("untracked");
    expect((await without.hostCall("GET", "alice")).status).toBe(200);
  });

  it("checking never extends the session: polled every minute, it still ends at 15", async () => {
    const t = on();
    for (let minute = 0; minute < 15; minute++) {
      expect((await t.hostCall("GET", "alice")).status).toBe(200);
      expect(t.checks.at(-1)).toMatchObject({
        state: "active",
        remainingMs: (15 - minute) * MINUTE,
      });
      t.clock.advance(MINUTE);
    }
    const refused = await t.hostCall("GET", "alice");
    expect([refused.status, refused.body.code]).toEqual([
      401,
      "session_expired",
    ]);
    expect(t.checks.at(-1)).toMatchObject({ state: "expired" });
    // Ended here, the host asked to end its own with this request's response.
    expect(t.ended).toEqual(["s-alice"]);
    expect((await t.call("GET", "/services")).body.code).toBe(
      "session_expired",
    );
  });

  it("a write reported from the host's route extends it; a read and a refresh do not", async () => {
    const t = on();
    expect((await t.hostCall("GET", "alice")).status).toBe(200);
    t.clock.advance(10 * MINUTE);
    const wrote = await t.hostCall("POST", "alice");
    expect(wrote.body).toMatchObject({
      state: "active",
      remainingMs: 15 * MINUTE,
    });
    t.app.get("/host/read", async (req, res) => {
      res.json(await t.api.sessions.activity(req, ["read"], res));
    });
    t.clock.advance(10 * MINUTE);
    expect((await t.hostCall("GET", "alice")).status).toBe(200);
    // A read is not activity under the default setting.
    const read = await t.app.fetch("/host/read", {
      headers: { "x-op": "alice" },
    });
    expect(await read.json()).toMatchObject({
      state: "active",
      remainingMs: 5 * MINUTE,
    });
    t.clock.advance(5 * MINUTE);
    expect((await t.hostCall("GET", "alice")).status).toBe(401);
  });

  it("in the warning only a write counts; the browser's kinds do not", async () => {
    const t = on();
    t.app.post("/host/pointer", async (req, res) => {
      res.json(await t.api.sessions.activity(req, ["pointer", "read"], res));
    });
    const pointer = async () =>
      (await (
        await t.app.fetch("/host/pointer", {
          method: "POST",
          headers: { "x-op": "alice" },
        })
      ).json()) as HostAnswer;
    expect((await pointer()).remainingMs).toBe(15 * MINUTE);
    t.clock.advance(10 * MINUTE);
    // Before the warning, pointer counts.
    expect((await pointer()).remainingMs).toBe(15 * MINUTE);
    t.clock.advance(14.5 * MINUTE);
    // In the last minute, it does not.
    expect((await pointer()).remainingMs).toBe(0.5 * MINUTE);
    expect((await t.hostCall("POST", "alice")).body.remainingMs).toBe(
      15 * MINUTE,
    );
  });

  it("refuses kinds it does not know, and confirm, which only the person's browser sends", async () => {
    const t = on();
    t.app.post("/host/odd", async (req, res) => {
      try {
        await t.api.sessions.activity(req, ["confirm" as never], res);
        res.json({ ok: true });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });
    const response = await t.app.fetch("/host/odd", {
      method: "POST",
      headers: { "x-op": "alice" },
    });
    expect(((await response.json()) as HostAnswer).error).toContain(
      "sessions.activity() takes kinds of",
    );
  });

  it("never marks the session as one whose browser shows a lock screen", async () => {
    // Only the host's routes: signed out at the end, not locked.
    const t = on(true);
    expect((await t.hostCall("GET", "alice")).status).toBe(200);
    expect((await t.hostCall("POST", "alice")).status).toBe(200);
    t.clock.advance(15 * MINUTE);
    const refused = await t.hostCall("GET", "alice");
    expect(refused.body.code).toBe("session_expired");
    expect(t.ended).toEqual(["s-alice"]);

    // Negative control: once its browser asks about it, the same session locks.
    const u = on(true);
    expect((await u.hostCall("GET", "alice")).status).toBe(200);
    await u.session();
    u.clock.advance(15 * MINUTE);
    const locked = await u.hostCall("GET", "alice");
    expect([locked.status, locked.body.code]).toEqual([401, "session_locked"]);
    expect(u.checks.at(-1)).toMatchObject({
      state: "locked",
      unlockWith: "totp",
      remainingMs: null,
    });
    expect(u.ended).toEqual([]);
  });

  it("a locked session's activity is answered as locked and never opens it", async () => {
    const t = on(true);
    await t.session("bob");
    t.clock.advance(15 * MINUTE);
    await t.sweep();
    t.app.post("/host/write", async (req, res) => {
      res.json(await t.api.sessions.activity(req, ["write"], res));
    });
    const answer = (await (
      await t.app.fetch("/host/write", {
        method: "POST",
        headers: { "x-op": "bob" },
      })
    ).json()) as HostAnswer;
    expect(answer).toMatchObject({
      state: "locked",
      unlockWith: "password",
      problem: { status: 401, code: "session_locked" },
    });
    expect((await t.session("bob")).body.idle.state).toBe("locked");
  });

  it("answers the same on two instances sharing the store", async () => {
    const clock = fakeClock();
    const store = memoryStore({ now: clock.now });
    const a = on(false, { store, clock });
    const b = on(false, { store, clock });
    expect((await a.hostCall("GET", "alice")).status).toBe(200);
    clock.advance(10 * MINUTE);
    expect((await b.hostCall("POST", "alice")).status).toBe(200);
    clock.advance(10 * MINUTE);
    // a sees b's write: 5 minutes left.
    expect((await a.hostCall("GET", "alice")).status).toBe(200);
    expect(a.checks.at(-1)?.remainingMs).toBe(5 * MINUTE);
    clock.advance(5 * MINUTE);
    await b.sweep();
    expect((await a.hostCall("GET", "alice")).body.code).toBe(
      "session_expired",
    );
    // Ended once, by the pass on b.
    expect([...a.ended, ...b.ended]).toEqual(["s-alice"]);
  });
});
