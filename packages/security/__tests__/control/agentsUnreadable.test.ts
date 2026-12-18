/**
 * An agent key whose sealed secret no longer opens (#1142): the store's
 * sealing key changed under the same id. The agents list still answers,
 * the key marked `unreadable` beside the readable ones; one agent answers
 * it; rotating it replaces the secret (no old one kept, audited as such);
 * revoking it works; making it again is the usual 409; its requests are
 * refused, never a 500. Every case has its negative control: the same read
 * with the right key, or another store error, which still propagates.
 */
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { createTestLogger } from "@bunnery/common";
import {
  AGENT_HEADER,
  AGENT_REQUEST_ID_HEADER,
  AGENT_SIGNATURE_HEADER,
  agentEnvelope,
  agentRequestId,
} from "../../lib/agent/protocol";
import { sealedFields } from "../../lib/sealing/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { sqliteStore } from "../../lib/store/index";
import { faultyStore } from "../../lib/testing/index";
import { cleanUp, controlPlane, tempDir } from "../agent/fixture";
import { testApi } from "./helpers";
import type { TestApi } from "./helpers";

afterAll(cleanUp);

/** The sealing key the agent was made under. */
const KEY_A = { id: "main", key: new Uint8Array(32).fill(1) };
/** Another key under the same id: the key that changed. */
const KEY_B = { id: "main", key: new Uint8Array(32).fill(2) };

/** A store over `path` sealing with `key`. */
function sealedStore(
  path: string,
  key: typeof KEY_A,
): ReturnType<typeof sqliteStore> {
  return sqliteStore({ path, codec: sealedFields({ keys: [key] }) });
}

/** Sends a signed `GET /agent/bundle` as `agent` with `secret`; its status. */
async function signedCall(
  t: TestApi,
  agent: string,
  secret: string,
): Promise<number> {
  const id = agentRequestId("bundle");
  const signature = await agentEnvelope.signEnvelope(null, {
    direction: "request",
    secret,
    now: t.clock.now(),
    id,
  });
  const response = await t.app.fetch(
    new Request(`http://cp.test${t.api.basePath}/agent/bundle`, {
      headers: {
        [AGENT_HEADER]: agent,
        [AGENT_SIGNATURE_HEADER]: signature,
        [AGENT_REQUEST_ID_HEADER]: id,
      },
    }),
  );
  await response.arrayBuffer();
  return response.status;
}

/**
 * `checkout-1` made under key A; then a control plane on the same file
 * under key B, where `checkout-2` is made: one unreadable agent, one not.
 */
async function changedKey(
  wrap?: (store: SecurityStoreDriver) => SecurityStoreDriver,
) {
  const path = join(tempDir(), "sealed.sqlite");
  const storeA = sealedStore(path, KEY_A);
  await storeA.connect();
  const before = await controlPlane({ store: storeA, agents: {} });
  const oldSecret = before.secret;
  before.api.close();
  await storeA.close();

  const storeB = sealedStore(path, KEY_B);
  await storeB.connect();
  const { logger, events } = createTestLogger();
  const t = testApi({
    store: wrap === undefined ? storeB : wrap(storeB),
    agents: {},
    logger,
  });
  const created = await t.call("POST", "/agents", {
    id: "checkout-2",
    service: "checkout",
  });
  expect(created.status).toBe(201);
  afterAll(async () => {
    t.api.close();
    await storeB.close();
  });
  return {
    t,
    path,
    events,
    oldSecret,
    secret2: created.body.secret as string,
    agents: t.api.plane.agents!,
  };
}

describe("an agent whose key does not open", () => {
  it("is listed as unreadable beside the readable ones; GET /agents and GET /agents/:id answer 200", async () => {
    const { t, events, agents } = await changedKey();
    const list = await t.call("GET", "/agents");
    expect(list.status).toBe(200);
    const items = list.body.items as {
      id: string;
      status: string;
      service: string;
      name: string;
      revision: number;
      createdBy: string;
      previousAcceptedUntil: number | null;
    }[];
    expect(items.map((item) => [item.id, item.status])).toEqual([
      ["checkout-1", "unreadable"],
      ["checkout-2", "never-seen"],
    ]);
    expect(items[0]).toMatchObject({
      service: "checkout",
      name: "checkout-1",
      createdBy: "alice",
      revision: 1,
      previousAcceptedUntil: null,
    });
    expect(JSON.stringify(list.body)).not.toContain("$sealed");
    const one = await t.call("GET", "/agents/checkout-1");
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ id: "checkout-1", status: "unreadable" });
    expect((await agents.get("checkout-1")).status).toBe("unreadable");
    // Named in a warning, with the reason and never a secret.
    const warning = events.find(
      (event) =>
        event.level === "warn" &&
        event.message.includes(`agent "checkout-1"'s key did not open`),
    );
    expect(warning?.fields).toMatchObject({
      agent: "checkout-1",
      reason: "auth",
      field: "secret",
    });
    // Once per key and revision, though it was listed and read three times.
    await t.call("GET", "/agents");
    expect(
      events.filter(
        (event) =>
          event.level === "warn" &&
          event.message.includes(`agent "checkout-1"'s key did not open`),
      ),
    ).toHaveLength(1);
    // The key itself still refuses to open: no plain fallback.
    expect(
      await agents.key("checkout-1").then(
        () => "opened",
        (error: Error) => error.name,
      ),
    ).toBe("SealedFieldError");
  });

  it("negative control: under the key it was sealed with, the same agent is readable", async () => {
    const { path } = await changedKey();
    const storeA = sealedStore(path, KEY_A);
    await storeA.connect();
    const t = testApi({ store: storeA, agents: {} });
    const items = (await t.call("GET", "/agents")).body.items as {
      id: string;
      status: string;
    }[];
    // checkout-2 was sealed under key B, so it is the unreadable one here.
    expect(items.map((item) => [item.id, item.status])).toEqual([
      ["checkout-1", "never-seen"],
      ["checkout-2", "unreadable"],
    ]);
    t.api.close();
    await storeA.close();
  });

  it("refuses its requests (fail closed, a 401, not a 500), and answers the readable agent's", async () => {
    const { t, oldSecret, secret2, events } = await changedKey();
    expect(await signedCall(t, "checkout-1", oldSecret)).toBe(401);
    expect(
      events.some(
        (event) =>
          event.level === "warn" &&
          event.message.includes("an agent whose key did not open") &&
          (event.fields as { agent?: string } | undefined)?.agent ===
            "checkout-1",
      ),
    ).toBe(true);
    // Negative control: the readable agent's signed request is answered.
    expect(await signedCall(t, "checkout-2", secret2)).not.toBe(401);
    expect(await signedCall(t, "checkout-2", secret2)).toBeLessThan(500);
  });

  it("rotates: a fresh secret, none kept, conditional on the revision, audited; then readable and verifying", async () => {
    const { t, oldSecret, agents } = await changedKey();
    // A stale revision is refused, as for any agent.
    const stale = await t.call("POST", "/agents/checkout-1/rotate", {
      revision: 7,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ status: "unreadable" });
    const rotated = await t.call("POST", "/agents/checkout-1/rotate", {
      revision: 1,
    });
    expect(rotated.status).toBe(200);
    const secret = rotated.body.secret as string;
    expect(typeof secret).toBe("string");
    expect(secret).not.toBe(oldSecret);
    expect(rotated.body.agent).toMatchObject({
      id: "checkout-1",
      status: "never-seen",
      previousAcceptedUntil: null,
      revision: 2,
    });
    expect(typeof rotated.body.agent.rotatedAt).toBe("number");
    // Readable again, with no old secret kept.
    const key = await agents.key("checkout-1");
    expect(key?.doc).toMatchObject({ secret, previous: null });
    expect(await signedCall(t, "checkout-1", secret)).not.toBe(401);
    expect(await signedCall(t, "checkout-1", oldSecret)).toBe(401);
    // Audited as a rotation that replaced an unreadable secret.
    const audit = (
      (await t.call("GET", "/audit?action=agent.rotate")).body.items as {
        phase: string;
        entry: { after: unknown; target: { id: string } };
      }[]
    ).filter((entry) => entry.phase === "intent");
    expect(audit).toHaveLength(1);
    expect(audit[0]!.entry.target.id).toBe("checkout-1");
    expect(audit[0]!.entry.after).toEqual({
      previousAcceptedUntil: null,
      replacedUnreadable: true,
    });
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it("rotating or revoking it logs no warning asking for a rotation, while reading it does (#1191)", async () => {
    /** The warnings that ask for `agent`'s key to be rotated. */
    const asks = (
      events: { level: string; message: string }[],
      agent: string,
    ) =>
      events.filter(
        (event) =>
          event.level === "warn" &&
          event.message.includes(`agent "${agent}"'s key did not open`),
      );
    // Rotated straight away, as the warning would ask: no warning, and none
    // from the stale-revision refusal either.
    const rotating = await changedKey();
    expect(
      (
        await rotating.t.call("POST", "/agents/checkout-1/rotate", {
          revision: 7,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await rotating.t.call("POST", "/agents/checkout-1/rotate", {
          revision: 1,
        })
      ).status,
    ).toBe(200);
    expect(asks(rotating.events, "checkout-1")).toEqual([]);
    // Readable afterwards: listing it warns about nothing.
    await rotating.t.call("GET", "/agents");
    expect(asks(rotating.events, "checkout-1")).toEqual([]);

    // Revoked straight away: no warning either.
    const revoking = await changedKey();
    expect(
      (
        await revoking.t.call("POST", "/agents/checkout-1/revoke", {
          revision: 1,
        })
      ).status,
    ).toBe(200);
    expect(asks(revoking.events, "checkout-1")).toEqual([]);

    // Negative control: reading the unreadable key still warns, once.
    const reading = await changedKey();
    expect((await reading.t.call("GET", "/agents/checkout-1")).status).toBe(
      200,
    );
    expect(asks(reading.events, "checkout-1")).toHaveLength(1);
  });

  it("revokes from the closed read, audited as usual", async () => {
    const { t, oldSecret } = await changedKey();
    const revoked = await t.call("POST", "/agents/checkout-1/revoke", {
      revision: 1,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({
      id: "checkout-1",
      status: "revoked",
      revision: 2,
    });
    expect(typeof revoked.body.revokedAt).toBe("number");
    expect(await signedCall(t, "checkout-1", oldSecret)).toBe(401);
    const audit = (
      (await t.call("GET", "/audit?action=agent.revoke")).body.items as {
        phase: string;
        entry: { after: unknown };
      }[]
    ).filter((entry) => entry.phase === "intent");
    expect(audit.map((entry) => entry.entry.after)).toEqual([
      { revokedBy: "alice", replacedUnreadable: true },
    ]);
    // Revoked is final: a rotation is the usual 409.
    expect(
      (await t.call("POST", "/agents/checkout-1/rotate", { revision: 2 }))
        .status,
    ).toBe(409);
  });

  it("revoked before its key changed, it is listed as revoked, with no warning", async () => {
    const path = join(tempDir(), "revoked.sqlite");
    const storeA = sealedStore(path, KEY_A);
    await storeA.connect();
    const before = await controlPlane({ store: storeA, agents: {} });
    expect(
      (
        await before.call("POST", "/agents/checkout-1/revoke", {
          revision: 1,
        })
      ).status,
    ).toBe(200);
    before.api.close();
    await storeA.close();
    const storeB = sealedStore(path, KEY_B);
    await storeB.connect();
    const { logger, events } = createTestLogger();
    const t = testApi({ store: storeB, agents: {}, logger });
    const one = await t.call("GET", "/agents/checkout-1");
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ status: "revoked", revision: 2 });
    expect(events.some((event) => event.level === "warn")).toBe(false);
    t.api.close();
    await storeB.close();
  });

  it("making it again with the same id is the usual 409, not an error", async () => {
    const { t } = await changedKey();
    const again = await t.call("POST", "/agents", {
      id: "checkout-1",
      service: "checkout",
    });
    expect(again.status).toBe(409);
    expect(again.body.detail).toBe('agent "checkout-1" exists');
  });

  it("negative control: another store error still fails the list", async () => {
    let failing = false;
    const { t, agents } = await changedKey((store) =>
      faultyStore(store, {
        fail: (operation) =>
          failing && operation === "list"
            ? new Error("the store is unreachable")
            : undefined,
      }),
    );
    failing = true;
    expect(
      await agents.list(50).then(
        () => "listed",
        (error: Error) => error.message,
      ),
    ).toBe("the store is unreachable");
    expect((await t.call("GET", "/agents")).status).toBe(500);
  });
});
