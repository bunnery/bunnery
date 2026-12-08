/**
 * The security UI's binding of the kit's idle calls (`idleCalls.ts`): each
 * answer of @bunnery/security's session routes sorted into the kit's
 * `IdleAnswer`, and the client's own idle plumbing (the refusal listener
 * and the hold).
 */
import type { MockHandler, MockReply } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { createSecurityClient } from "../../../app/security/api/client";
import { expectAbsent } from "../../harness/assert";
import { breakGlassStore } from "../../../app/security/session/breakGlass";
import { securityIdleCalls } from "../../../app/security/session/idleCalls";
import { securityConfig } from "./config";
import { mockApi, problem } from "./mockApi";

/** A storage nobody else reads. */
function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

/** The binding and its client over a fake API answering `routes`. */
function bind(routes: Record<string, MockHandler | MockReply>) {
  const config = securityConfig();
  const api = mockApi(config.apiBase, routes);
  const client = createSecurityClient(
    config,
    breakGlassStore(memoryStorage()),
    { fetch: api.fetch },
  );
  return { calls: securityIdleCalls(client), client, api };
}

const signal = new AbortController().signal;

/** An active session's answer. */
const ACTIVE = {
  operatorId: "op",
  idle: {
    state: "active",
    timeoutMs: 900_000,
    remainingMs: 600_000,
    warnBeforeMs: 60_000,
    activity: ["pointer"],
    onExpire: "lock",
    unlockWith: "password",
  },
} as const;

describe("securityIdleCalls", () => {
  it("answers GET /session as a session", async () => {
    const { calls } = bind({ "GET /session": { body: ACTIVE } });
    expect(await calls.state({ signal })).toEqual({
      kind: "session",
      ...ACTIVE,
    });
  });

  it("sorts the idle refusals and a wrong unlock", async () => {
    const { calls } = bind({
      "GET /session": problem(401, "session_locked"),
      "POST /session/activity": problem(401, "session_expired"),
      "POST /session/unlock": problem(422, "unlock_failed", {
        attemptsLeft: 3,
      }),
    });
    expect(await calls.state({ signal })).toEqual({
      kind: "refused",
      reason: "locked",
    });
    expect(await calls.activity(["pointer"], { signal })).toEqual({
      kind: "refused",
      reason: "expired",
    });
    expect(await calls.unlock({ password: "x" }, { signal })).toEqual({
      kind: "failed",
      attemptsLeft: 3,
    });
  });

  it("reads an API without the routes (404) and a caller who is not signed in (401) as no idle timeout", async () => {
    for (const reply of [
      problem(404, "not_found"),
      problem(401, "unauthenticated"),
    ]) {
      const { calls } = bind({ "GET /session": reply });
      expect(await calls.state({ signal })).toEqual({
        kind: "session",
        operatorId: "",
        idle: null,
      });
    }
  });

  it("throws what the tracker must retry: a 5xx and a network failure", async () => {
    const { calls } = bind({ "GET /session": problem(503, "internal") });
    await expect(calls.state({ signal })).rejects.toMatchObject({
      status: 503,
    });
    const config = securityConfig();
    const offline = securityIdleCalls(
      createSecurityClient(config, breakGlassStore(memoryStorage()), {
        fetch: () => Promise.reject(new TypeError("offline")),
      }),
    );
    await expect(offline.state({ signal })).rejects.toMatchObject({
      status: 0,
    });
  });

  it("keeps the timeout's length from any answer's timeoutMs, not from what is left; an answer with none keeps the last", async () => {
    let reply: unknown = {
      ...ACTIVE,
      idle: { ...ACTIVE.idle, timeoutMs: 420_000, remainingMs: 1_000 },
    };
    const { calls } = bind({
      "GET /session": () => ({ body: reply }),
      "POST /session/activity": {
        body: {
          ...ACTIVE,
          idle: { ...ACTIVE.idle, timeoutMs: 300_000, remainingMs: 300_000 },
        },
      },
      "POST /session/unlock": {
        body: {
          ...ACTIVE,
          idle: { ...ACTIVE.idle, timeoutMs: 120_000, remainingMs: 119_000 },
        },
      },
    });
    expectAbsent(calls.timeoutMs(), "the timeout before any answer");
    await calls.state({ signal });
    // The length, though only a second is left.
    expect(calls.timeoutMs()).toBe(420_000);
    await calls.activity(["pointer"], { signal });
    expect(calls.timeoutMs()).toBe(300_000);
    await calls.unlock({ password: "pw" }, { signal });
    expect(calls.timeoutMs()).toBe(120_000);
    reply = { operatorId: "op", idle: null };
    await calls.state({ signal });
    expect(calls.timeoutMs()).toBe(120_000);
  });

  it("sends the kinds and the CSRF header", async () => {
    const { calls, api } = bind({
      "POST /session/activity": { body: ACTIVE },
    });
    await calls.activity(["pointer", "confirm"], { signal });
    const sent = api.calls.find((call) => call.path === "/session/activity")!;
    expect(sent.body).toEqual({ kinds: ["pointer", "confirm"] });
    expect(sent.headers.get("x-bun-security-csrf")).toBe("1");
  });

  it("unlocks with only the factors typed", async () => {
    const { calls, api } = bind({ "POST /session/unlock": { body: ACTIVE } });
    await calls.unlock({ code: "123456" }, { signal });
    expect(api.calls.at(-1)!.body).toEqual({ code: "123456" });
  });

  it("ends the session, and treats one already gone (401) or no route (404) as ended; a 5xx is retried", async () => {
    for (const reply of [
      { status: 204 },
      problem(401, "unauthenticated"),
      problem(404, "not_found"),
    ]) {
      const { calls } = bind({ "POST /session/end": reply });
      await calls.end({ signal });
    }
    const { calls } = bind({ "POST /session/end": problem(502, "internal") });
    await expect(calls.end({ signal })).rejects.toMatchObject({ status: 502 });
  });
});

describe("the client's idle plumbing", () => {
  it("tells listeners of an idle refusal on any call but the session's own", async () => {
    const { client } = bind({
      "GET /bans": problem(401, "session_locked"),
      "GET /audit": problem(401, "session_expired"),
      "GET /session": problem(401, "session_locked"),
      "GET /services": problem(401, "unauthenticated"),
      "GET /session-policy": problem(401, "session_expired"),
    });
    const heard: string[] = [];
    const off = client.onSessionRefused((reason) => heard.push(reason));
    for (const path of [
      "/bans",
      "/audit",
      "/session",
      "/services",
      "/session-policy",
    ])
      await client.fetch(`/security/api${path}`);
    expect(heard).toEqual(["locked", "expired", "expired"]);
    off();
    await client.fetch("/security/api/bans");
    expect(heard).toHaveLength(3);
  });

  it("holds every call but the session's own until released, and lets an aborted one go", async () => {
    const { client, api } = bind({
      "GET /bans": { body: { items: [] } },
      "GET /session": { body: ACTIVE },
      "POST /session/unlock": { body: ACTIVE },
    });
    client.hold(true);
    const held = client.fetch("/security/api/bans");
    await client.fetch("/security/api/session");
    await client.fetch("/security/api/session/unlock", {
      method: "POST",
      body: "{}",
    });
    const aborted = new AbortController();
    const dropped = client.fetch("/security/api/bans", {
      signal: aborted.signal,
    });
    aborted.abort();
    await expect(dropped).rejects.toBeDefined();
    await Bun.sleep(10);
    expect(api.calls.map((call) => call.path)).toEqual([
      "/session",
      "/session/unlock",
    ]);
    client.hold(false);
    expect((await held).status).toBe(200);
    expect(api.calls.map((call) => call.path)).toEqual([
      "/session",
      "/session/unlock",
      "/bans",
    ]);
  });
});
