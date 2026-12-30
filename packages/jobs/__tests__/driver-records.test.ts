import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@bunnery/common/contract";
import { DEFAULT_JOB_OPTIONS } from "../lib/queue/options";
import {
  isJsonObject,
  isStoredJobOption,
  readJobRecord,
  readQueuedTrigger,
  readRunRecord,
  readSerializedErrors,
  readStored,
  readStoredJobOptions,
} from "../lib/drivers/records";

/** A job record as a driver writes it, round-tripped through JSON. */
function storedJob(overrides: JsonObject = {}): JsonObject {
  const record: JsonObject = {
    id: "1",
    name: "email",
    data: { to: "ada@example.com" },
    opts: { ...DEFAULT_JOB_OPTIONS },
    state: "waiting",
    priority: 0,
    runAt: 1,
    createdAt: 1,
    processedOn: null,
    finishedOn: null,
    expiresAt: null,
    attemptsMade: 0,
    maxAttempts: 1,
    stalledCount: 0,
    progress: null,
    returnValue: null,
    failedReason: null,
    stacktrace: [],
    lockToken: null,
    lockExpiresAt: null,
    workerId: null,
    repeatKey: null,
    flow: null,
    ...overrides,
  };
  return record;
}

describe("driver record readers", () => {
  test("a stored job reads back as it was written", () => {
    const job = storedJob({ progress: { step: 2 }, returnValue: [1, 2] });
    expect<object>(readJobRecord(job, "job")).toBe(job);
  });

  test("a job of the wrong shape is refused, naming where it was read", () => {
    expect(() =>
      readJobRecord(storedJob({ state: "lost" }), "jobs/1.json"),
    ).toThrow("jobs/1.json is not a job record");
    expect(() => readJobRecord(storedJob({ priority: "high" }), "job")).toThrow(
      TypeError,
    );
    expect(() =>
      readJobRecord(storedJob({ opts: { priority: "0" } }), "job"),
    ).toThrow("job is not a job record");
    expect(() =>
      readJobRecord(storedJob({ flow: { parent: null } }), "job"),
    ).toThrow(TypeError);
    expect(() => readJobRecord([storedJob()], "job")).toThrow(TypeError);
  });

  test("options an older version left out read as the defaults", () => {
    const job = readJobRecord(storedJob({ opts: { attempts: 7 } }), "job");
    expect(job.opts).toEqual({ ...DEFAULT_JOB_OPTIONS, attempts: 7 });
    const whole = storedJob();
    expect<object | undefined>(readJobRecord(whole, "job").opts).toBe(
      isJsonObject(whole.opts) ? whole.opts : undefined,
    );
  });

  test("a mask that is not a number reads as no mask, and nothing else is dropped", () => {
    const whole = { ...DEFAULT_JOB_OPTIONS, priority: 3, explicit: "4" };
    const read = readStoredJobOptions(whole, "opts");
    expect(read).toEqual({ ...DEFAULT_JOB_OPTIONS, priority: 3 });
    expect("explicit" in read).toBe(false);
    expect(
      readStoredJobOptions({ attempts: 2, explicit: [1] }, "opts"),
    ).toEqual({ ...DEFAULT_JOB_OPTIONS, attempts: 2 });
    expect(
      readStoredJobOptions({ ...DEFAULT_JOB_OPTIONS, explicit: 5 }, "opts")
        .explicit,
    ).toBe(5);
    expect(() =>
      readStoredJobOptions({ attempts: "2", explicit: "4" }, "opts"),
    ).toThrow("opts is not a job's options");
  });

  test("a run record and a queued trigger check their fixed sets", () => {
    const run: JsonObject = {
      runId: "r1",
      runnerId: "nightly",
      attempt: 1,
      source: "manual",
      mode: "spawn",
      host: "h",
      startedAt: 1,
      status: "success",
    };
    expect<object>(readRunRecord(run, "run")).toBe(run);
    expect(() => readRunRecord({ ...run, status: "done" }, "run")).toThrow(
      TypeError,
    );
    const trigger: JsonObject = {
      id: "t1",
      source: "schedule",
      requestedAt: 1,
      requestedBy: "cron",
    };
    expect<object>(readQueuedTrigger(trigger, "trigger")).toBe(trigger);
    expect(() =>
      readQueuedTrigger({ ...trigger, source: "queued" }, "trigger"),
    ).toThrow(TypeError);
  });

  test("readStored answers null for no text, bad text and JSON null", () => {
    expect(readStored(undefined, readRunRecord, "run")).toBeNull();
    expect(readStored("{not json", readRunRecord, "run")).toBeNull();
    expect(readStored("null", readRunRecord, "run")).toBeNull();
    expect(() => readStored("{}", readRunRecord, "run")).toThrow(
      "run is not a run record",
    );
  });

  test("an option override and stack traces are checked by kind", () => {
    expect(isStoredJobOption("priority", 3)).toBe(true);
    expect(isStoredJobOption("priority", "3")).toBe(false);
    expect(isStoredJobOption("deadLetter", undefined)).toBe(true);
    expect(
      readSerializedErrors([{ name: "Error", message: "boom" }], "trace"),
    ).toHaveLength(1);
    expect(() => readSerializedErrors([{ name: "Error" }], "trace")).toThrow(
      "trace[0] is not a serialised error",
    );
  });
});
