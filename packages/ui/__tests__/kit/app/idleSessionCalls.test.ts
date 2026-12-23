/**
 * The idle tracker's calls over @bunnery/security's control-plane session
 * routes (`app/kit/idle/sessionCalls.ts`, what `mountIdleTimeout` sends
 * through): each route's method, path, headers and body, and each answer
 * sorted as the security UI's binding sorts it, the throws (which the
 * tracker retries) included.
 */
import { describe, expect, it } from "bun:test";
import {
  controlPlaneSessionCalls,
  DEFAULT_SESSION_CSRF_HEADER,
  idleChannelName,
} from "../../../app/kit/idle/sessionCalls";

/** One request seen. */
interface Seen {
  /** The URL. */
  url: string;
  /** The init. */
  init: RequestInit;
}

/** Calls whose `fetch` answers `reply` and logs each request. */
function over(reply: () => Response, options: { csrfHeader?: string } = {}) {
  const seen: Seen[] = [];
  const calls = controlPlaneSessionCalls({
    apiBase: "/security/api/",
    fetch: async (url, init) => {
      seen.push({ url, init });
      return reply();
    },
    ...options,
  });
  return { calls, seen };
}

/** A JSON answer. */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const IDLE = {
  state: "active",
  remainingMs: 600_000,
  warnBeforeMs: 60_000,
  activity: ["pointer", "keyboard"],
  onExpire: "lock",
  unlockWith: "totp",
  timeoutMs: 900_000,
};

const signal = new AbortController().signal;

describe("controlPlaneSessionCalls: the requests", () => {
  it("GET /session with no CSRF header and no body; the POSTs with it, JSON where there is a body", async () => {
    const { calls, seen } = over(() =>
      json(200, { operatorId: "op-1", idle: IDLE }),
    );
    await calls.state({ signal });
    await calls.activity(["pointer", "confirm"], { signal });
    await calls.unlock({ password: "pw", code: "123456" }, { signal });
    const { seen: ended, calls: endCalls } = over(
      () => new Response(null, { status: 204 }),
    );
    await endCalls.end({ signal });

    expect(seen.map((s) => [s.init.method, s.url])).toEqual([
      ["GET", "/security/api/session"],
      ["POST", "/security/api/session/activity"],
      ["POST", "/security/api/session/unlock"],
    ]);
    const headers = seen.map((s) => s.init.headers as Record<string, string>);
    expect(headers[0]![DEFAULT_SESSION_CSRF_HEADER]).toBeUndefined();
    expect(seen[0]!.init.body).toBeUndefined();
    expect(headers[1]![DEFAULT_SESSION_CSRF_HEADER]).toBe("1");
    expect(headers[1]!["content-type"]).toBe("application/json");
    expect(JSON.parse(seen[1]!.init.body as string)).toEqual({
      kinds: ["pointer", "confirm"],
    });
    expect(JSON.parse(seen[2]!.init.body as string)).toEqual({
      password: "pw",
      code: "123456",
    });
    expect(seen.every((s) => s.init.signal === signal)).toBe(true);
    expect(seen.every((s) => s.init.credentials === "same-origin")).toBe(true);
    // End has no body, and still the CSRF header.
    expect(ended[0]!.url).toBe("/security/api/session/end");
    expect(ended[0]!.init.method).toBe("POST");
    expect(ended[0]!.init.body).toBeUndefined();
    expect(
      (ended[0]!.init.headers as Record<string, string>)[
        DEFAULT_SESSION_CSRF_HEADER
      ],
    ).toBe("1");
  });

  it("sends only the unlock fields typed, under the host's CSRF header", async () => {
    const { calls, seen } = over(
      () => json(200, { operatorId: "op-1", idle: IDLE }),
      { csrfHeader: "x-csrf" },
    );
    await calls.unlock({ code: "123456" }, { signal });
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({
      code: "123456",
    });
    expect((seen[0]!.init.headers as Record<string, string>)["x-csrf"]).toBe(
      "1",
    );
  });

  it("names the tabs' channel as the security UI does, so both pages share it", () => {
    expect(idleChannelName("/security/api")).toBe(
      "bun-ui:security:idle:/security/api",
    );
  });
});

describe("controlPlaneSessionCalls: the answers", () => {
  it("a session, and the timeout's length kept", async () => {
    const { calls } = over(() => json(200, { operatorId: "op-1", idle: IDLE }));
    expect(calls.timeoutMs()).toBeNull();
    expect(await calls.state({ signal })).toEqual({
      kind: "session",
      operatorId: "op-1",
      idle: IDLE as never,
    });
    expect(calls.timeoutMs()).toBe(900_000);
  });

  it("no idle timeout (idle: null)", async () => {
    const { calls } = over(() => json(200, { operatorId: "op-1", idle: null }));
    expect(await calls.state({ signal })).toEqual({
      kind: "session",
      operatorId: "op-1",
      idle: null,
    });
  });

  it("401 session_expired and session_locked are refusals; 422 unlock_failed the tries left", async () => {
    expect(
      await over(() => json(401, { code: "session_expired" })).calls.state({
        signal,
      }),
    ).toEqual({ kind: "refused", reason: "expired" });
    expect(
      await over(() => json(401, { code: "session_locked" })).calls.activity(
        ["pointer"],
        { signal },
      ),
    ).toEqual({ kind: "refused", reason: "locked" });
    expect(
      await over(() =>
        json(422, { code: "unlock_failed", attemptsLeft: 3 }),
      ).calls.unlock({ password: "x" }, { signal }),
    ).toEqual({ kind: "failed", attemptsLeft: 3 });
  });

  it("404 (no routes) and any other 401 (nobody signed in): no idle timeout here", async () => {
    for (const reply of [
      () => json(404, { code: "not_found" }),
      () => json(401, { code: "unauthorized" }),
      () => new Response("Unauthorized", { status: 401 }),
    ]) {
      expect(await over(reply).calls.state({ signal })).toEqual({
        kind: "session",
        operatorId: "",
        idle: null,
      });
    }
  });

  it("throws for a 5xx, another 4xx, or a body it cannot read, so the tracker retries", async () => {
    await expect(
      over(() => json(503, { code: "unavailable" })).calls.state({ signal }),
    ).rejects.toThrow("failed with 503 unavailable");
    await expect(
      over(() => json(403, { code: "forbidden" })).calls.state({ signal }),
    ).rejects.toThrow("failed with 403 forbidden");
    await expect(
      over(() =>
        json(200, { operatorId: "op-1", idle: { state: "odd" } }),
      ).calls.state({ signal }),
    ).rejects.toThrow("is not one the idle timeout reads");
    await expect(
      over(() => new Response("<html>", { status: 200 })).calls.state({
        signal,
      }),
    ).rejects.toThrow("is not one the idle timeout reads");
  });

  it("end: done on 204, and on 401 or 404 (nothing left to end); throws otherwise", async () => {
    for (const status of [204, 401, 404]) {
      await over(() => new Response(null, { status })).calls.end({ signal });
    }
    await expect(
      over(() => new Response(null, { status: 500 })).calls.end({ signal }),
    ).rejects.toThrow("failed with 500");
  });

  it("a network failure is thrown as it was", async () => {
    const calls = controlPlaneSessionCalls({
      apiBase: "/api",
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    await expect(calls.state({ signal })).rejects.toThrow("Failed to fetch");
  });
});
