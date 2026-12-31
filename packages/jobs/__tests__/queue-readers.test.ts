import { describe, expect, test } from "bun:test";
import type { JobsDriver, QueueRef } from "../lib/drivers/index";
import type { JsonValue } from "@bunnery/common/contract";
import { MemoryDriver } from "../lib/drivers/memory-driver";
import {
  decodeRewriteCursor,
  encodeRewriteCursor,
  sanitizeJobDefaults,
  sameOptionValue,
} from "../lib/queue/jobDefaults";
import { readStoredLimits } from "../lib/queue/limits";
import {
  readDebouncePointer,
  readThrottlePointer,
  setReservedState,
} from "../lib/queue/windows";
import {
  readWorkerConfig,
  readWorkerControl,
  readWorkerStop,
  workerConfigName,
  workerControlName,
  workerStopName,
} from "../lib/queue/workerControl";

// The readers that replaced the stored-value casts: each returns a fresh,
// well-typed copy of what it can read, and leaves out (or refuses) what it
// cannot. Each case has its control: the well-formed value read whole.

describe("readStoredLimits", () => {
  test("reads well-formed limits into a fresh copy", () => {
    const stored = {
      rate: { max: 5, duration: 1000 },
      concurrency: 2,
      names: { send: { rate: { max: 1, duration: 10 }, concurrency: 1 } },
    };
    const read = readStoredLimits(stored);
    expect(read).toEqual(stored);
    expect(read).not.toBe(stored);
    expect(read?.names?.send).not.toBe(stored.names.send);
  });

  test("a value that is not an object is no limits", () => {
    for (const value of [null, undefined, 3, "limits", [1, 2]]) {
      expect(readStoredLimits(value), String(value)).toBeNull();
    }
  });

  test("malformed members are left out, the rest kept", () => {
    expect(
      readStoredLimits({
        rate: { max: "5", duration: 1000 },
        concurrency: "2",
        names: { send: "fast", mail: { rate: { max: 1 }, concurrency: 3 } },
      }),
    ).toEqual({ names: { mail: { concurrency: 3 } } });
  });
});

describe("readDebouncePointer / readThrottlePointer", () => {
  test("read well-formed pointers", () => {
    expect(readDebouncePointer({ jobId: "a", at: 1, ready: true })).toEqual({
      jobId: "a",
      at: 1,
      ready: true,
    });
    expect(readThrottlePointer({ jobId: "a", until: 9, at: 1 })).toEqual({
      jobId: "a",
      until: 9,
      at: 1,
    });
  });

  test("a pointer without its job id, or a throttle without until, is unreadable", () => {
    expect(readDebouncePointer({ at: 1 })).toBeUndefined();
    expect(readDebouncePointer({ jobId: 7 })).toBeUndefined();
    expect(readDebouncePointer(null)).toBeUndefined();
    expect(readThrottlePointer({ jobId: "a" })).toBeUndefined();
    expect(readThrottlePointer({ jobId: "a", until: "9" })).toBeUndefined();
  });

  test("ill-typed optional fields are dropped, not kept", () => {
    expect(readDebouncePointer({ jobId: "a", at: "1", ready: 1 })).toEqual({
      jobId: "a",
    });
  });
});

describe("sanitizeJobDefaults", () => {
  test("keeps checked copies, in key order", () => {
    const backoff = { jitter: 0.5, delay: 100, type: "fixed" };
    const { values, issues } = sanitizeJobDefaults({
      timeout: 5000,
      attempts: 3,
      backoff,
      removeOnFail: { ttl: 60_000 },
    });
    expect(issues).toEqual([]);
    expect(Object.keys(values)).toEqual([
      "attempts",
      "backoff",
      "timeout",
      "removeOnFail",
    ]);
    expect(values.backoff).toEqual({ type: "fixed", delay: 100, jitter: 0.5 });
    expect(values.backoff).not.toBe(backoff);
  });

  test("drops what fails its check, saying why", () => {
    const { values, issues } = sanitizeJobDefaults({
      attempts: "3",
      backoff: { type: "linear", delay: 1 },
      color: "red",
    });
    expect(values).toEqual({});
    expect(issues).toHaveLength(3);
  });

  test("stored values that are not an object", () => {
    expect(sanitizeJobDefaults(undefined)).toEqual({ values: {}, issues: [] });
    expect(sanitizeJobDefaults([1]).issues).toEqual([
      "stored values are not an object",
    ]);
  });

  test("sameOptionValue compares JSON values whatever their key order", () => {
    expect(sameOptionValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameOptionValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameOptionValue(3, 3)).toBe(true);
  });
});

describe("decodeRewriteCursor", () => {
  test("reads back what encodeRewriteCursor wrote", () => {
    const cursor = encodeRewriteCursor("waiting", [12, "job-1"]);
    expect(
      decodeRewriteCursor(cursor, ["waiting", "delayed"], ["number", "string"]),
    ).toEqual({ state: "waiting", key: [12, "job-1"] });
  });

  test("refuses another state, a part of the wrong type, or garbage", () => {
    const cursor = encodeRewriteCursor("waiting", [12, "job-1"]);
    expect(() =>
      decodeRewriteCursor(cursor, ["delayed"], ["number", "string"]),
    ).toThrow("cursor is not one this walk issued");
    expect(() =>
      decodeRewriteCursor(cursor, ["waiting"], ["string", "string"]),
    ).toThrow("cursor is not one this walk issued");
    expect(() =>
      decodeRewriteCursor("jd1.!!!", ["waiting"], ["number"]),
    ).toThrow("cursor is not one this walk issued");
  });
});

describe("worker control entries read field by field", () => {
  const q: QueueRef = { ns: "readers", queue: "q" };

  async function driverWith(
    name: string,
    value: JsonValue,
  ): Promise<JobsDriver> {
    const driver = new MemoryDriver();
    await setReservedState(driver, q, name, value, null);
    return driver;
  }

  test("a config entry keeps only well-typed settings in bounds", async () => {
    const driver = await driverWith(workerConfigName("k"), {
      v: 1,
      key: "k",
      values: { concurrency: 4, pollInterval: "fast", lockDuration: -1 },
      at: 7,
    });
    const read = await readWorkerConfig(driver, q, "k");
    expect(read?.value).toEqual({
      v: 1,
      key: "k",
      values: { concurrency: 4 },
      at: 7,
    });
  });

  test("a control entry with a state no controller asks for is absent", async () => {
    const good = await driverWith(workerControlName("w1"), {
      v: 1,
      id: "w1",
      key: "k",
      incarnation: 3,
      state: "paused",
      at: 5,
      persist: "key",
      by: "ops",
    });
    expect((await readWorkerControl(good, q, "w1"))?.value).toEqual({
      v: 1,
      id: "w1",
      key: "k",
      incarnation: 3,
      state: "paused",
      at: 5,
      persist: "key",
      by: "ops",
    });

    const bad = await driverWith(workerControlName("w1"), {
      v: 1,
      id: "w1",
      state: "stopping",
    });
    expect(await readWorkerControl(bad, q, "w1")).toBeNull();
  });

  test("a control entry's unknown persistence is dropped", async () => {
    const driver = await driverWith(workerControlName("w2"), {
      v: 1,
      id: "w2",
      state: "stopped",
      persist: "forever",
    });
    const read = await readWorkerControl(driver, q, "w2");
    expect(read?.value.state).toBe("stopped");
    expect(read?.value.persist).toBeUndefined();
  });

  test("a stop entry falls back to its key when its own is not a string", async () => {
    const driver = await driverWith(workerStopName("k"), {
      v: 1,
      key: 42,
      at: "now",
      by: 3,
    });
    expect((await readWorkerStop(driver, q, "k"))?.value).toEqual({
      v: 1,
      key: "k",
      at: 0,
    });
  });
});
