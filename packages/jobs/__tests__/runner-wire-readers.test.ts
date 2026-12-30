import { describe, expect, it } from "bun:test";
import type { RunRecord } from "../lib/drivers/index";
import { readStoredLastError, readStoredSchedule } from "../lib/runner/config";
import { readTypedRunRecord } from "../lib/runner/declared";
import {
  readHandler,
  readHandlerLater,
} from "../lib/runner/executors/executor";
import {
  isJsonTree,
  isJsonTreeObject,
  isSerializedError,
  readChildToParent,
  isMainThreadStart,
  readParentToChild,
} from "../lib/runner/protocol";
import { InvalidHandlerError } from "../lib/shared/errors";

/**
 * The readers that take a runner's messages off the wire (a child's IPC, a
 * thread's `postMessage`, a container's stdin) and its stored fields off the
 * driver. Each refused case is the negative control of the check it
 * exercises: without that check it would be read as valid.
 */

/** A start context as `toSerializable` builds it, `args` dropped by JSON. */
function context(): Record<string, string | number | boolean | null> {
  return {
    runId: "r1",
    runnerId: "nightly",
    runnerName: "nightly",
    namespace: "ns",
    attempt: 1,
    source: "manual",
    mode: "child-process",
    startedAt: 1,
    deadline: null,
    file: "/jobs/nightly.ts",
    closeTimeout: 5000,
    forwardLogs: true,
  };
}

describe("readParentToChild", () => {
  it("reads every message the parent sends", () => {
    const start = { t: "start", runId: "r1", ctx: context() };
    expect(readParentToChild(start)).toEqual<typeof start>(start);
    expect(
      readParentToChild({ t: "message", runId: "r1", data: { a: 1 } }),
    ).toEqual({ t: "message", runId: "r1", data: { a: 1 } });
    expect(
      readParentToChild({ t: "close", runId: "r1", reason: "timeout" }),
    ).toEqual({ t: "close", runId: "r1", reason: "timeout" });
  });

  it("reads a start marked from the parent's main thread as a start", () => {
    const start = { t: "start", runId: "r1", ctx: context() };
    expect(readParentToChild({ ...start, mainThread: true })).toEqual<
      typeof start
    >(start);
  });

  it("refuses what the parent never sends", () => {
    for (const value of [
      null,
      "start",
      { t: "start" },
      { t: "start", runId: 1, ctx: context() },
      { t: "start", runId: "r1" },
      { t: "start", runId: "r1", ctx: { ...context(), attempt: "1" } },
      { t: "start", runId: "r1", ctx: { ...context(), mode: "fork" } },
      { t: "start", runId: "r1", ctx: { ...context(), source: "cron" } },
      { t: "start", runId: "r1", ctx: { ...context(), kind: "task" } },
      { t: "start", runId: "r1", ctx: { ...context(), job: { id: 1 } } },
      { t: "close", runId: "r1", reason: "bored" },
      { t: "close", runId: "r1" },
      { t: "resume", runId: "r1" },
    ]) {
      expect(readParentToChild(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});

describe("isMainThreadStart", () => {
  it("is true only for a start marked with a true mainThread", () => {
    const start = { t: "start", runId: "r1", ctx: context() };
    expect(isMainThreadStart({ ...start, mainThread: true })).toBe(true);
    for (const value of [
      start,
      { ...start, mainThread: false },
      { ...start, mainThread: "true" },
      { ...start, mainThread: 1 },
      { t: "message", runId: "r1", data: {}, mainThread: true },
      null,
      "start",
    ]) {
      expect(isMainThreadStart(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("readChildToParent", () => {
  it("reads every message the child sends", () => {
    const messages = [
      { t: "ready", pid: 7, protocol: 1 },
      { t: "started", runId: "r1" },
      { t: "progress", runId: "r1", value: 40 },
      { t: "progress", runId: "r1", value: { step: "b" } },
      { t: "message", runId: "r1", data: [1] },
      {
        t: "log",
        runId: "r1",
        level: "warn",
        message: "slow",
        fields: { ms: 9 },
      },
      { t: "output", runId: "r1", stream: "stderr", chunk: "x" },
      { t: "done", runId: "r1", result: [1] },
      { t: "error", runId: "r1", error: { name: "Error", message: "boom" } },
    ];
    for (const message of messages) {
      expect(readChildToParent(message)).toEqual<typeof message>(message);
    }
  });

  it("reads a thread's progress object as JSON would carry it", () => {
    const at = new Date(0);
    expect(
      readChildToParent({ t: "progress", runId: "r1", value: { at } }),
    ).toEqual({ t: "progress", runId: "r1", value: { at: at.toISOString() } });
  });

  it("keeps an Error in a thread's log fields", () => {
    const error = new Error("inner");
    const message = readChildToParent({
      t: "log",
      runId: "r1",
      level: "error",
      message: "failed",
      fields: { error },
    });
    expect(message?.t === "log" ? message.fields.error : undefined).toBe(error);
  });

  it("refuses what the child never sends", () => {
    const cycle: Record<string, object> = {};
    cycle.self = cycle;
    for (const value of [
      undefined,
      42,
      { t: "ready", pid: "7", protocol: 1 },
      { t: "ready", pid: 7 },
      { t: "started" },
      { t: "progress", runId: "r1", value: "half" },
      { t: "progress", runId: "r1", value: [1] },
      { t: "progress", runId: "r1", value: cycle },
      { t: "progress", runId: "r1" },
      { t: "log", runId: "r1", level: "loud", message: "x", fields: {} },
      { t: "log", runId: "r1", level: "info", message: 1, fields: {} },
      { t: "log", runId: "r1", level: "info", message: "x", fields: 1 },
      { t: "output", runId: "r1", stream: "stdin", chunk: "x" },
      { t: "error", runId: "r1", error: "boom" },
      { t: "error", runId: "r1", error: { message: "boom" } },
      { t: "exit", runId: "r1" },
    ]) {
      expect(readChildToParent(value)).toBeUndefined();
    }
  });
});

describe("isSerializedError", () => {
  it("needs a string name and a string message", () => {
    expect(isSerializedError({ name: "E", message: "m", stack: "s" })).toBe(
      true,
    );
    expect(isSerializedError(new Error("m"))).toBe(true);
    expect(isSerializedError({ name: "E" })).toBe(false);
    expect(isSerializedError({ name: 1, message: "m" })).toBe(false);
    expect(isSerializedError("E: m")).toBe(false);
  });
});

describe("isJsonTree", () => {
  it("accepts JSON and refuses what JSON cannot carry", () => {
    class Point {
      x = 1;
    }
    expect(isJsonTree({ a: [1, "b", null, true, { c: 2 }] })).toBe(true);
    expect(isJsonTree(Object.create(null))).toBe(true);
    const shared = { n: 1 };
    expect(isJsonTree({ a: shared, b: [shared] })).toBe(true);
    const cycle: Record<string, object> = {};
    cycle.self = cycle;
    expect(isJsonTree(cycle)).toBe(false);
    expect(isJsonTree([[cycle]])).toBe(false);
    for (const value of [
      Number.NaN,
      Infinity,
      undefined,
      1n,
      () => 1,
      new Date(0),
      new Map(),
      new Point(),
      { a: undefined },
      [new Date(0)],
    ]) {
      expect(isJsonTree(value)).toBe(false);
    }
    expect(isJsonTreeObject({ a: 1 })).toBe(true);
    expect(isJsonTreeObject([1])).toBe(false);
    expect(isJsonTreeObject(null)).toBe(false);
  });
});

describe("readStoredSchedule", () => {
  it("reads each stored schedule shape", () => {
    expect(readStoredSchedule('{"cron":"* * * * *","tz":"UTC"}')).toEqual({
      cron: "* * * * *",
      tz: "UTC",
    });
    expect(readStoredSchedule('{"every":1000,"anchor":5}')).toEqual({
      every: 1000,
      anchor: 5,
    });
    expect(readStoredSchedule('{"every":1000}')).toEqual({ every: 1000 });
    expect(readStoredSchedule('{"at":17}')).toEqual({ at: 17 });
    expect(readStoredSchedule("null")).toBeNull();
  });

  it("drops a member of the wrong type, and refuses any other shape", () => {
    expect(readStoredSchedule('{"cron":"* * * * *","tz":3}')).toEqual({
      cron: "* * * * *",
    });
    for (const raw of [
      '{"cron":5}',
      '{"every":"1s"}',
      "[1]",
      '"daily"',
      "{}",
    ]) {
      expect(readStoredSchedule(raw)).toBeUndefined();
    }
  });

  it("throws on text that is not JSON, as JSON.parse does", () => {
    expect(() => readStoredSchedule("{")).toThrow(SyntaxError);
  });
});

describe("readStoredLastError", () => {
  it("reads a name and a message, and nothing else", () => {
    expect(
      readStoredLastError('{"name":"TypeError","message":"x","stack":"s"}'),
    ).toEqual({ name: "TypeError", message: "x" });
    for (const raw of ['{"name":"E"}', '{"name":1,"message":"x"}', "null"]) {
      expect(readStoredLastError(raw)).toBeUndefined();
    }
  });
});

describe("readHandler", () => {
  it("takes the module's default function, or the module when it is one", () => {
    const handler = (): number => 1;
    expect(readHandler({ default: handler }, "a.ts")).toBe(handler);
    expect(readHandler(handler, "a.ts")).toBe(handler);
  });

  it("names what is wrong with any other module", () => {
    expect(() => readHandler({ default: 1 }, "a.ts")).toThrow(
      "the default export is number",
    );
    expect(() => readHandler({ run: () => 1 }, "a.ts")).toThrow(
      "there is no default export",
    );
    expect(() => readHandler(null, "a.ts")).toThrow(InvalidHandlerError);
  });

  it("defers the refusal until the handler is asked for", () => {
    const later = readHandlerLater({ default: "x" }, "a.ts");
    expect(later).toThrow(InvalidHandlerError);
  });
});

describe("readTypedRunRecord", () => {
  const base: RunRecord = {
    runId: "r1",
    runnerId: "nightly",
    attempt: 1,
    source: "manual",
    mode: "in-process",
    host: "test-host",
    startedAt: 1,
    status: "success",
  };

  it("keeps the result as the declared type", () => {
    const typed = readTypedRunRecord<{ n: number }>({
      ...base,
      result: { n: 1 },
    });
    expect(typed.result).toEqual({ n: 1 });
  });

  it("adds no result key when the record has none", () => {
    expect(readTypedRunRecord(base)).not.toHaveProperty("result");
  });
});
