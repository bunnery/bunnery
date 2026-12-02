/**
 * A role binding under two-person approvals waits for a second operator,
 * step-up hook or not: otherwise one owner could bind a second identity of
 * their own and approve their own dangerous changes with it (#932). A
 * break-glass session is the exception: it binds at once, as before, since
 * it exists to act alone in an emergency.
 *
 * Negative control: with approvals off, a stepped-up owner binds at once,
 * as before.
 */
import { describe, expect, it } from "bun:test";
import { totpCode } from "../../lib/control/index";
import { base32Decode } from "../../lib/control/audit/breakglass";
import { testApi } from "./helpers";

/** The break-glass account's TOTP secret and password, for the exception's test. */
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const PASSWORD = "correct horse battery staple";
// A cheap argon2id cost: verify follows the hash's own parameters.
const passwordHash = await Bun.password.hash(PASSWORD, {
  algorithm: "argon2id",
  memoryCost: 4096,
  timeCost: 1,
});
/** The header a break-glass token travels in. */
const BREAK_GLASS_HEADER = "x-bun-security-break-glass";

/** A step-up hook that always holds: the operator has just proven a second factor. */
const FRESH = { verify: () => true, challenge: () => "/mfa" };

/** Binds `operator` as an owner on `global`, as `as`. */
function bindOwner(
  call: ReturnType<typeof testApi>["call"],
  operator: string,
  as = "alice",
) {
  return call(
    "POST",
    "/role-bindings",
    { operator, role: "owner", scope: "global" },
    as,
  );
}

/** A dangerous change of `global` (an allow entry on a production service), proposed by `as`. */
async function proposeDangerous(
  call: ReturnType<typeof testApi>["call"],
  as = "alice",
) {
  await call(
    "POST",
    "/services",
    { id: "shop", name: "Shop", environment: "production" },
    as,
  );
  await call(
    "PUT",
    "/policies/global/draft",
    {
      policy: { lists: [{ ip: "198.51.100.0/24", action: "allow" }] },
      revision: null,
    },
    as,
  );
  return await call(
    "POST",
    "/policies/global/publish",
    { expectedHead: null },
    as,
  );
}

describe("a role binding under two-person approvals", () => {
  it("opens an approval even with a step-up hook, saying why", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
      stepUp: FRESH,
    });
    const bound = await bindOwner(call, "alice-2");
    expect([bound.status, bound.body.action, bound.body.status]).toEqual([
      202,
      "roleBinding.create",
      "pending",
    ]);
    expect(bound.body.dangerous).toEqual([
      "a role binding: under two-person approvals a second operator approves it",
    ]);
    // Nothing is bound until a second operator approves.
    expect((await call("GET", "/role-bindings")).body.items).toEqual([]);
    // Its author cannot approve it.
    const self = await call(
      "POST",
      `/approvals/${bound.body.id}/approve`,
      { revision: bound.body.revision },
      "alice",
    );
    expect([self.status, self.body.code]).toEqual([403, "self_approval"]);
  });

  it("so the second identity cannot approve its owner's dangerous change", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
      stepUp: FRESH,
    });
    await bindOwner(call, "alice-2");
    const proposed = await proposeDangerous(call);
    expect([proposed.status, proposed.body.status]).toEqual([202, "pending"]);
    const decided = await call(
      "POST",
      `/approvals/${proposed.body.id}/approve`,
      { revision: proposed.body.revision },
      "alice-2",
    );
    expect(decided.status).toBe(403);
    expect(decided.body.code).toBe("forbidden");
  });

  it("is bound once another operator approves it", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
      stepUp: FRESH,
      owners: ["alice", "bob"],
    });
    const bound = await bindOwner(call, "carol");
    const approved = await call(
      "POST",
      `/approvals/${bound.body.id}/approve`,
      { revision: bound.body.revision },
      "bob",
    );
    expect([approved.status, approved.body.approval.status]).toEqual([
      200,
      "approved",
    ]);
    const items = (await call("GET", "/role-bindings")).body.items as {
      operator: string;
      role: string;
      createdBy: string;
    }[];
    expect(items).toEqual([
      expect.objectContaining({
        operator: "carol",
        role: "owner",
        createdBy: "alice",
      }),
    ]);
  });

  it("still asks its author for a step-up first where a hook is set", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
      stepUp: { verify: () => false, challenge: () => "/mfa" },
    });
    const asked = await bindOwner(call, "alice-2");
    expect([asked.status, asked.body.code]).toEqual([401, "step_up_required"]);
    expect((await call("GET", "/approvals")).body.items).toEqual([]);
  });

  it("without a hook, opens an approval as before", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
    });
    const bound = await bindOwner(call, "alice-2");
    expect([bound.status, bound.body.action]).toEqual([
      202,
      "roleBinding.create",
    ]);
  });

  it("negative control: with approvals off, a stepped-up owner binds at once", async () => {
    const { call } = testApi({
      allowWithoutStepUp: undefined,
      stepUp: FRESH,
    });
    const bound = await bindOwner(call, "alice-2");
    expect([bound.status, bound.body.operator, bound.body.role]).toEqual([
      201,
      "alice-2",
      "owner",
    ]);
  });

  it("a break-glass session binds at once, audited as break-glass; an owner still gets the approval", async () => {
    const { call, clock } = testApi({
      allowWithoutStepUp: undefined,
      approvals: "two-person",
      stepUp: FRESH,
      breakGlass: { passwordHash, totpSecret: SECRET },
    });
    const code = totpCode(
      base32Decode(SECRET),
      Math.floor(clock.now() / 30_000),
    );
    const login = await call(
      "POST",
      "/break-glass/session",
      { password: PASSWORD, code },
      null,
    );
    expect(login.status).toBe(200);
    const as = { [BREAK_GLASS_HEADER]: login.body.token as string };
    const bound = await call(
      "POST",
      "/role-bindings",
      { operator: "eve", role: "admin", scope: "global" },
      null,
      as,
    );
    expect([bound.status, bound.body.operator, bound.body.role]).toEqual([
      201,
      "eve",
      "admin",
    ]);
    // Its intent and its done entry, both by break-glass, stepped up.
    const audit = (await call("GET", "/audit?action=roleBinding.create")).body
      .items as {
      phase: string;
      entry: { actor: unknown; stepUp: boolean };
    }[];
    expect(audit.map((item) => item.phase).sort()).toEqual(["done", "intent"]);
    for (const item of audit) {
      expect(item.entry.actor).toEqual({
        id: "break-glass",
        kind: "break-glass",
      });
      expect(item.entry.stepUp).toBe(true);
    }
    expect((await call("GET", "/approvals")).body.items).toEqual([]);
    // In the same API, an ordinary owner's binding still waits.
    const owner = await bindOwner(call, "alice-2");
    expect([owner.status, owner.body.action]).toEqual([
      202,
      "roleBinding.create",
    ]);
  });
});
