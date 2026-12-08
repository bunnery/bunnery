/**
 * Someone acting on an operator's behalf (`Operator.realActor`; plan
 * `docs/plans/bun-auth/two-person-impersonation.md`, PR-T1): two-person
 * approval compares accountable people (the operator plus any real actor),
 * in `"hook"` and `"approvals"` mode alike; `onBehalfOf` limits what such a
 * request may do; and the audit records the real actor, filters by it and
 * checks its column against the hashed body.
 *
 * The operators: alice, bob and xavier are owners; xavier is the admin who
 * impersonates. A request names its operator in `x-op` and its real actor
 * in `x-real`.
 */
import { Database } from "bun:sqlite";
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SecurityApiOptions } from "../../lib/control/index";
import { sqliteStore } from "../../lib/store/index";
import { fakeClock } from "../helpers";
import { testApi } from "./helpers";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** The operator from `x-op`, with a real actor from `x-real` (named `X-Real`'s upper case). */
const authenticate: SecurityApiOptions["authenticate"] = (req) => {
  const id = req.request.headers.get("x-op");
  if (id === null) return null;
  const real = req.request.headers.get("x-real");
  return {
    id,
    name: id.toUpperCase(),
    ...(real === null
      ? {}
      : { realActor: { id: real, name: real.toUpperCase() } }),
  };
};

/** The headers for a request whose real actor is `real`. */
const by = (real: string): Record<string, string> => ({ "x-real": real });

/** The two modes two-person approval runs in. */
const MODES = {
  hook: {
    approvals: "two-person",
    stepUp: { verify: () => true, challenge: () => "/mfa" },
  },
  approvals: {
    approvals: "two-person",
    allowWithoutStepUp: undefined,
  },
} as const satisfies Record<string, Partial<SecurityApiOptions>>;

/**
 * An API in `mode` over a store where a publish would turn a dry-run rule
 * on (dangerous), so a publish opens an approval in both modes. The state
 * is made by an API without approvals over the same store.
 */
async function setUp(
  mode: keyof typeof MODES,
  extra: Partial<SecurityApiOptions> = {},
) {
  const base = testApi();
  await base.call("POST", "/services", { id: "checkout", name: "Checkout" });
  await base.call("PUT", "/policies/global/draft", {
    policy: { limits: [{ id: "x", limit: 10, window: "1m", mode: "dryRun" }] },
    revision: null,
  });
  const head = (
    await base.call("POST", "/policies/global/publish", {
      expectedHead: null,
      confirm: "global",
    })
  ).body.version.id as string;
  await base.call("PUT", "/policies/global/draft", {
    policy: { limits: [{ id: "x", limit: 10, window: "1m" }] },
    revision: null,
  });
  const t = testApi({
    store: base.store,
    owners: ["alice", "bob", "xavier"],
    authenticate,
    ...MODES[mode],
    ...extra,
  });
  /** Opens an approval of the publish as `op`, on `real`'s behalf if given. */
  const propose = async (op: string, real?: string): Promise<any> => {
    const opened = await t.call(
      "POST",
      "/policies/global/publish",
      { expectedHead: head },
      op,
      real === undefined ? {} : by(real),
    );
    expect(opened.status).toBe(202);
    return opened.body;
  };
  /** Approves (or rejects) approval `id` as `op`, on `real`'s behalf if given. */
  const decide = async (
    id: string,
    op: string,
    real?: string,
    verb: "approve" | "reject" = "approve",
    revision = 1,
  ) =>
    await t.call(
      "POST",
      `/approvals/${id}/${verb}`,
      { revision },
      op,
      real === undefined ? {} : by(real),
    );
  return { ...t, head, propose, decide };
}

describe.each(["hook", "approvals"] as const)(
  "two-person approval compares accountable people (%s mode; case 7)",
  (mode) => {
    it("case 1: xavier proposes as himself and approves while impersonating bob: refused", async () => {
      const { propose, decide } = await setUp(mode);
      const approval = await propose("xavier");
      expect(approval.authorRealActor).toBeNull();
      const refused = await decide(approval.id, "bob", "xavier");
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
      // The overlap is named; which side matched is not.
      expect(refused.body.detail).toContain('"xavier"');
      expect(refused.body.detail).not.toMatch(/real actor|impersonat/i);
    });

    it("case 2 (and 4, xavier being an owner): xavier proposes while impersonating alice and approves as himself: refused", async () => {
      const { propose, decide } = await setUp(mode);
      const approval = await propose("alice", "xavier");
      expect(approval.author).toBe("alice");
      expect(approval.authorRealActor).toEqual({
        id: "xavier",
        name: "XAVIER",
      });
      const refused = await decide(approval.id, "xavier");
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
    });

    it("case 3: xavier impersonates alice to propose and bob to approve: refused", async () => {
      const { propose, decide } = await setUp(mode);
      const approval = await propose("alice", "xavier");
      const refused = await decide(approval.id, "bob", "xavier");
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
    });

    it("case 5: the impersonation ends between the proposal and the decision: still refused, from what the approval recorded", async () => {
      const { propose, decide, call, clock } = await setUp(mode);
      const approval = await propose("alice", "xavier");
      clock.advance(3_600_000 + 1); // The impersonation session is gone.
      const read = await call(
        "GET",
        `/approvals/${approval.id}`,
        undefined,
        "bob",
      );
      expect(read.body.authorRealActor).toEqual({
        id: "xavier",
        name: "XAVIER",
      });
      expect((await decide(approval.id, "xavier")).body.code).toBe(
        "self_approval",
      );
    });

    it("case 6: rejecting, or closing an emergency review, while impersonating: refused on overlap", async () => {
      const { propose, decide, call, head } = await setUp(mode);
      const approval = await propose("xavier");
      const rejected = await decide(approval.id, "bob", "xavier", "reject");
      expect([rejected.status, rejected.body.code]).toEqual([
        403,
        "self_approval",
      ]);
      if (mode === "hook") {
        // An emergency publishes at once and opens a review (hook mode: in
        // approvals mode every publish waits for an approval instead).
        const done = await call(
          "POST",
          "/policies/global/publish",
          { expectedHead: head, emergency: true },
          "xavier",
        );
        expect(done.body.review.status).toBe("review");
        const closed = await decide(done.body.review.id, "bob", "xavier");
        expect([closed.status, closed.body.code]).toEqual([
          403,
          "self_approval",
        ]);
        // Control: bob himself closes it.
        expect((await decide(done.body.review.id, "bob")).status).toBe(200);
      }
    });

    it("case 9: an approval opened before the upgrade (no real actor recorded) is compared by its author alone", async () => {
      const { propose, decide, store, call } = await setUp(mode);
      const approval = await propose("alice", "xavier");
      // As 3.3 stored it: neither field.
      const doc = (await store.get("approval", approval.id))!;
      const {
        authorRealActor: _author,
        decidedByRealActor: _decider,
        ...old
      } = doc.doc as Record<string, unknown>;
      expect(
        (await store.put("approval", approval.id, old, doc.revision)).ok,
      ).toBe(true);
      const read = await call("GET", `/approvals/${approval.id}`);
      expect(read.body.authorRealActor).toBeNull();
      expect(read.body.decidedByRealActor).toBeNull();
      // Its author is still refused ...
      expect((await decide(approval.id, "alice")).body.code).toBe(
        "self_approval",
      );
      // ... and xavier, not on record, goes ahead, as before 3.4.0.
      const approved = await decide(
        approval.id,
        "bob",
        "xavier",
        "approve",
        doc.revision + 1,
      );
      expect(approved.status).toBe(200);
      expect(approved.body.approval.decidedByRealActor).toEqual({
        id: "xavier",
        name: "XAVIER",
      });
    });

    it("case 11 (the control): two real people, alice proposes and bob approves; each real actor is recorded", async () => {
      const { propose, decide } = await setUp(mode);
      const approval = await propose("alice");
      const approved = await decide(approval.id, "bob");
      expect(approved.status).toBe(200);
      expect(approved.body.approval).toMatchObject({
        status: "approved",
        decidedBy: "bob",
        authorRealActor: null,
        decidedByRealActor: null,
      });
      // Two different admins on two sides overlap with no one.
      const second = await setUp(mode);
      const other = await second.propose("alice", "xavier");
      const ok = await second.decide(other.id, "bob", "yvonne");
      expect(ok.status).toBe(200);
      expect(ok.body.approval).toMatchObject({
        authorRealActor: { id: "xavier", name: "XAVIER" },
        decidedByRealActor: { id: "yvonne", name: "YVONNE" },
      });
    });
  },
);

describe("onBehalfOf", () => {
  it('"allow" (the default): /operators/me names the real actor, and a change goes ahead under the operator\'s permissions', async () => {
    const { call } = testApi({ authenticate });
    const me = await call(
      "GET",
      "/operators/me",
      undefined,
      "alice",
      by("xavier"),
    );
    expect(me.body).toMatchObject({
      id: "alice",
      realActor: { id: "xavier", name: "XAVIER" },
    });
    expect((await call("GET", "/operators/me")).body.realActor).toBeNull();
    expect(
      (
        await call(
          "POST",
          "/services",
          { id: "s1", name: "S1" },
          "alice",
          by("xavier"),
        )
      ).status,
    ).toBe(201);
    // The operator's permissions, not the real actor's: dave has none.
    expect(
      (
        await call(
          "POST",
          "/services",
          { id: "s2", name: "S2" },
          "dave",
          by("alice"),
        )
      ).body.code,
    ).toBe("forbidden");
  });

  it('"read-only": reads and the read-only POSTs pass, every change is 403 acting_on_behalf and audited; the operator alone is unaffected', async () => {
    const { call, api } = testApi({ authenticate, onBehalfOf: "read-only" });
    await call("POST", "/services", { id: "checkout", name: "Checkout" });
    expect(
      (await call("GET", "/services", undefined, "alice", by("xavier"))).status,
    ).toBe(200);
    const tested = await call(
      "POST",
      "/rules/test",
      { service: "checkout", method: "GET", path: "/", peer: "203.0.113.5" },
      "alice",
      by("xavier"),
    );
    expect(tested.status).toBe(200);
    for (const [method, path, body] of [
      ["POST", "/services", { id: "s1", name: "S1" }],
      ["PUT", "/policies/global/draft", { policy: {}, revision: null }],
      ["DELETE", "/services/checkout?revision=1", undefined],
    ] as const) {
      const refused = await call(method, path, body, "alice", by("xavier"));
      expect([method, refused.status, refused.body.code]).toEqual([
        method,
        403,
        "acting_on_behalf",
      ]);
    }
    // Control: the same change by the operator alone.
    expect(
      (await call("POST", "/services", { id: "s1", name: "S1" })).status,
    ).toBe(201);
    const refusals = (
      await call("GET", "/audit?action=access.refused", undefined, "alice")
    ).body.items;
    expect(refusals.length).toBe(3);
    expect(refusals[0].entry.actor).toEqual({
      id: "alice",
      kind: "operator",
      realActor: { id: "xavier", name: "XAVIER" },
    });
    expect(refusals[0].entry.reason).toBe("acting_on_behalf");
    expect((await api.verifyAudit()).ok).toBe(true);
  });

  it('"refuse": every request is 403 acting_on_behalf, reads included; the operator alone is unaffected', async () => {
    const { call } = testApi({ authenticate, onBehalfOf: "refuse" });
    for (const path of ["/services", "/operators/me"]) {
      const refused = await call("GET", path, undefined, "alice", by("xavier"));
      expect([path, refused.status, refused.body.code]).toEqual([
        path,
        403,
        "acting_on_behalf",
      ]);
      expect((await call("GET", path)).status).toBe(200);
    }
  });

  it("refuses an unknown value, and a malformed realActor from authenticate is a server error", async () => {
    expect(() =>
      testApi({ onBehalfOf: "never" as unknown as "allow" }),
    ).toThrow('onBehalfOf must be "allow", "read-only" or "refuse"');
    for (const realActor of [
      { id: "" },
      { id: 7 },
      "xavier",
      { id: "x", name: 1 },
    ]) {
      const { call } = testApi({
        authenticate: () => ({ id: "alice", realActor }) as never,
      });
      expect((await call("GET", "/services")).status).toBe(500);
    }
  });
});

describe("the audit records the real actor", () => {
  /** An API over a SQLite file, and the file opened directly. */
  async function sqliteApi() {
    const dir = mkdtempSync(join(tmpdir(), "bsec-real-actor-"));
    dirs.push(dir);
    const path = join(dir, "security.sqlite");
    const clock = fakeClock();
    const store = sqliteStore({ path, now: clock.now });
    await store.connect();
    const t = testApi({ store, now: clock.now, authenticate });
    return { ...t, db: new Database(path) };
  }

  it("an entry with a real actor verifies beside entries without one, and the realActor filter returns that person's entries only", async () => {
    const { call, api, db } = await sqliteApi();
    await call("POST", "/services", { id: "a", name: "A" });
    await call(
      "POST",
      "/services",
      { id: "b", name: "B" },
      "alice",
      by("xavier"),
    );
    await call(
      "POST",
      "/services",
      { id: "c", name: "C" },
      "bob",
      by("yvonne"),
    );
    await call("POST", "/services", { id: "d", name: "D" }, "bob");
    expect((await api.verifyAudit()).ok).toBe(true);
    const xavier = (await call("GET", "/audit?realActor=xavier&direction=asc"))
      .body.items;
    expect(xavier.length).toBeGreaterThan(0);
    for (const item of xavier) {
      expect(item.actor).toBe("alice");
      expect(item.entry.actor.realActor).toEqual({
        id: "xavier",
        name: "XAVIER",
      });
    }
    expect(
      xavier.map(
        (item: { entry: { target?: { id: string } } }) => item.entry.target?.id,
      ),
    ).toContain("b");
    // The operator's own id is not a real actor.
    expect((await call("GET", "/audit?realActor=alice")).body.items).toEqual(
      [],
    );
    // Entries without one keep their old shape (no realActor key), so their hashes are as before.
    const plain = (await call("GET", "/audit?actor=bob&direction=desc")).body
      .items[0];
    expect(Object.keys(plain.entry.actor).sort()).toEqual(["id", "kind"]);
    db.close();
  });

  it("a planted real_actor that disagrees with the hashed body fails the verify; a row not filled yet (null) is skipped", async () => {
    const { call, api, db } = await sqliteApi();
    await call(
      "POST",
      "/services",
      { id: "a", name: "A" },
      "alice",
      by("xavier"),
    );
    await call("POST", "/services", { id: "b", name: "B" });
    expect((await api.verifyAudit()).ok).toBe(true); // control
    db.run(`UPDATE bun_security_audit SET real_actor = NULL WHERE n = 1`);
    expect((await api.verifyAudit()).ok).toBe(true);
    db.run(`UPDATE bun_security_audit SET real_actor = 'mallory' WHERE n = 2`);
    db.run(`UPDATE bun_security_audit SET real_actor = 'mallory' WHERE n = 3`);
    const verified = await api.verifyAudit();
    expect(
      verified.problems.map((problem) => [problem.n, problem.reason]),
    ).toEqual([
      [2, "hash-mismatch"],
      [3, "hash-mismatch"],
    ]);
    expect(verified.problems[0].detail).toContain("real actor");
    db.close();
  });
});

describe("a role binding's approval (#932) records the real actor too", () => {
  it.each(["hook", "approvals"] as const)(
    "%s mode: bob binds on xavier's behalf, xavier cannot approve it as himself, alice can",
    async (mode) => {
      const { call } = testApi({
        owners: ["alice", "bob", "xavier"],
        authenticate,
        ...MODES[mode],
      });
      const opened = await call(
        "POST",
        "/role-bindings",
        { operator: "dave", role: "viewer", scope: "global" },
        "bob",
        by("xavier"),
      );
      expect(opened.status).toBe(202);
      expect(opened.body).toMatchObject({
        action: "roleBinding.create",
        author: "bob",
        authorRealActor: { id: "xavier", name: "XAVIER" },
      });
      const refused = await call(
        "POST",
        `/approvals/${opened.body.id}/approve`,
        { revision: 1 },
        "xavier",
      );
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "self_approval",
      ]);
      // Control: a second person.
      expect(
        (
          await call(
            "POST",
            `/approvals/${opened.body.id}/approve`,
            { revision: 1 },
            "alice",
          )
        ).status,
      ).toBe(200);
    },
  );
});
