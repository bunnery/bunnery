import type { BunRequest } from "@bunnery/common";
import type { ResolvedJobsApiSerializers } from "../../lib/api/config";
import type {
  DriverEvent,
  JobRecord,
  RepeatRecord,
  RunRecord,
  SharedRunnerInfo,
} from "../../lib/index";
import { describe, expect, it } from "bun:test";
import {
  JOB_READ_INCLUDE,
  toEventDto,
  toJobDto,
  toRepeatableDto,
  toRunnerInfoDto,
  toRunRecordDto,
} from "../../lib/api/serialize";

/**
 * Each `serialize` hook call gets its own copy of what it shapes.
 *
 * A DTO carries some of its record's nested values, and one record or event
 * is shaped for many requests and sessions: a list read's records, a driver
 * that hands out what it holds, an event fanned out to every subscriber and
 * kept for a resume. A hook may change what it is given in place, which the
 * README allows, so each call is handed a copy, and a change made for one
 * principal reaches neither the record nor anyone else. With no hook nothing
 * is copied.
 */

/** A request from one principal; the hooks read only its role header. */
function principal(role: string): BunRequest {
  return {
    getHeader: (name: string) => (name === "x-role" ? role : undefined),
  } as unknown as BunRequest;
}

const reader = principal("reader");
const admin = principal("admin");

const defaults: ResolvedJobsApiSerializers = {
  exposeStacks: false,
  exposeRunnerFiles: false,
  exposeProcessorFiles: false,
  exposeEndpoints: false,
  exposeSummonHandles: false,
  exposeHosts: true,
};

/** A copy that shares nothing with what it was taken from. */
function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Whether `req` is a principal whose view is redacted. */
function redacted(req: BunRequest): boolean {
  return req.getHeader("x-role") !== "admin";
}

/** A record whose every nested value a hook could reach. */
function nestedJob(): JobRecord {
  const failure = {
    name: "Error",
    message: "earlier",
    data: { account: { id: "acct-1" } },
  };
  return {
    id: "1",
    name: "signup",
    data: { email: "ada@example.com", profile: { ssn: "123-45-6789" } },
    opts: {
      priority: 0,
      attempts: 3,
      backoff: { type: "exponential", delay: 100 },
      timeout: 0,
      removeOnComplete: false,
      removeOnFail: false,
      keepStacktraces: 10,
    },
    state: "completed",
    priority: 0,
    runAt: 10,
    createdAt: 1,
    processedOn: 5,
    finishedOn: 6,
    expiresAt: null,
    attemptsMade: 2,
    maxAttempts: 3,
    stalledCount: 0,
    progress: { step: { name: "upload" } },
    returnValue: { invoice: { total: 42 } },
    failedReason: failure,
    stacktrace: [failure],
    lockToken: null,
    lockExpiresAt: null,
    workerId: "w1",
    repeatKey: null,
    flow: {
      parent: null,
      children: [{ queue: "q", id: "c" }],
      pending: 0,
      values: { "q:c": { secret: "child-value" } },
      failures: {},
      recorded: true,
    },
  };
}

describe("serialize hooks get their own copy", () => {
  it("serialize.job: one principal's in-place edits reach neither the record nor the next principal", () => {
    const record = nestedJob();
    const before = snapshot(record);
    const options: ResolvedJobsApiSerializers = {
      ...defaults,
      job: (dto, _record, req) => {
        if (redacted(req)) {
          (dto.data as { profile: { ssn: string } }).profile.ssn = "***";
          (dto.returnValue as { invoice: { total: number } }).invoice.total = 0;
          (dto.progress as { step: { name: string } }).step.name = "hidden";
          (
            dto.opts as unknown as { backoff: { delay: number } }
          ).backoff.delay = -1;
          (dto.flow!.values["q:c"] as { secret: string }).secret = "***";
          (dto.failedReason!.data as { account: { id: string } }).account.id =
            "***";
          (dto.stacktrace![0].data as { account: { id: string } }).account.id =
            "***";
        }
        return dto;
      },
    };
    const include = new Set([...JOB_READ_INCLUDE, "stacktrace" as const]);

    const seenByReader = toJobDto(
      record,
      { queue: "mail", include, req: reader },
      options,
    );
    expect(seenByReader.data).toEqual({
      email: "ada@example.com",
      profile: { ssn: "***" },
    });
    expect(record).toEqual(before);

    const seenByAdmin = toJobDto(
      record,
      { queue: "mail", include, req: admin },
      options,
    );
    expect(seenByAdmin.data).toEqual(before.data);
    expect(seenByAdmin.returnValue).toEqual(before.returnValue);
    expect(seenByAdmin.progress as unknown).toEqual(before.progress);
    expect(seenByAdmin.flow!.values).toEqual(before.flow!.values);
    expect(seenByAdmin.failedReason!.data).toEqual(before.failedReason!.data);
    expect(seenByAdmin.stacktrace![0].data).toEqual(before.stacktrace[0].data);
    expect(
      (seenByAdmin.opts as unknown as { backoff: unknown }).backoff,
    ).toEqual({ type: "exponential", delay: 100 });
  });

  it("serialize.repeatable: edits stay with the call that made them", () => {
    const record: RepeatRecord = {
      key: "nightly",
      name: "report",
      data: { filters: { region: ["eu"] } },
      opts: nestedJob().opts,
      every: 60_000,
      count: 0,
      nextRunAt: 1,
      nextJobId: "repeat:nightly:1",
      createdAt: 1,
      updatedAt: 1,
    };
    const before = snapshot(record);
    const options: ResolvedJobsApiSerializers = {
      ...defaults,
      repeatable: (dto, _record, req) => {
        if (redacted(req)) {
          (dto.data as { filters: { region: string[] } }).filters.region.push(
            "added for the reader",
          );
        }
        return dto;
      },
    };
    const input = { queue: "mail", include: JOB_READ_INCLUDE };
    toRepeatableDto(record, { ...input, req: reader }, options);
    expect(record).toEqual(before);
    expect(
      toRepeatableDto(record, { ...input, req: admin }, options).data,
    ).toEqual({ filters: { region: ["eu"] } });
  });

  it("serialize.run and serialize.runner: edits stay with the call that made them", () => {
    const run: RunRecord = {
      runId: "run-1",
      runnerId: "cleanup",
      attempt: 1,
      source: "manual",
      mode: "in-process",
      host: "h",
      startedAt: 1,
      status: "failed",
      result: { rows: [{ id: 1 }] },
      error: { name: "Error", message: "boom", data: { query: { id: 7 } } },
    };
    const before = snapshot(run);
    const runOptions: ResolvedJobsApiSerializers = {
      ...defaults,
      run: (dto, _record, req) => {
        if (redacted(req)) {
          (dto.result as { rows: { id: number }[] }).rows[0].id = 0;
          (dto.error!.data as { query: { id: number } }).query.id = 0;
        }
        return dto;
      },
    };
    toRunRecordDto(run, reader, runOptions);
    expect(run).toEqual(before);
    expect(toRunRecordDto(run, admin, runOptions).result).toEqual(
      before.result,
    );

    // A runner hook alone also sees the runs and the schedule it carries.
    const info = {
      id: "cleanup",
      namespace: "api-serialize-copies",
      isLocal: true,
      name: "Cleanup",
      schedule: { every: 1000 },
      nextRunAt: null,
      isPaused: false,
      isRunning: true,
      queuedTriggers: 0,
      stats: {
        success: 1,
        failed: 1,
        timeout: 0,
        killed: 0,
        skipped: 0,
        queued: 0,
        total: 2,
      },
      lastRun: run,
      local: { status: "running", activeRuns: [run], nextRunAt: null },
    } as unknown as SharedRunnerInfo;
    const infoBefore = snapshot(info);
    const runnerOptions: ResolvedJobsApiSerializers = {
      ...defaults,
      runner: (dto, _info, req) => {
        if (redacted(req)) {
          (dto.schedule as { every: number }).every = 0;
          (dto.lastRun!.result as { rows: { id: number }[] }).rows[0].id = 0;
          (
            dto.local!.activeRuns[0].result as { rows: { id: number }[] }
          ).rows.push({ id: 99 });
        }
        return dto;
      },
    };
    toRunnerInfoDto(info, reader, runnerOptions);
    expect(snapshot(info)).toEqual(infoBefore);
    const seenByAdmin = toRunnerInfoDto(info, admin, runnerOptions);
    expect(seenByAdmin.schedule).toEqual({ every: 1000 });
    expect(seenByAdmin.lastRun!.result).toEqual(before.result);
    expect(seenByAdmin.local!.activeRuns[0].result).toEqual(before.result);
  });

  it("serialize.event: each session's call gets its own payload, the hook's event argument included", () => {
    const event: DriverEvent = {
      v: 1,
      ns: "api-serialize-copies",
      origin: "o",
      kind: "queue",
      type: "progress",
      target: "mail",
      id: "1",
      at: 7,
      payload: { id: "1", progress: { step: { name: "upload" } } },
    };
    const before = snapshot(event);
    const options: ResolvedJobsApiSerializers = {
      ...defaults,
      event: (dto, raw, req) => {
        if (redacted(req)) {
          const payload = dto.payload as unknown as Record<string, unknown> & {
            progress: { step: { name: string } };
          };
          payload.viewer = req.getHeader("x-role");
          payload.progress.step.name = "hidden";
          (
            raw.payload as unknown as { progress: { step: { name: string } } }
          ).progress.step.name = "changed through the event";
        }
        return dto;
      },
    };

    const forReader = toEventDto(event, reader, options)!;
    // Within one call the DTO and the event argument are one copy.
    expect(forReader.payload as unknown).toEqual({
      id: "1",
      progress: { step: { name: "changed through the event" } },
      viewer: "reader",
    });
    expect(event).toEqual(before);
    expect(toEventDto(event, admin, options)!.payload).toEqual(before.payload);
  });

  it("copies nothing when no hook is set", () => {
    const record = nestedJob();
    const dto = toJobDto(
      record,
      { queue: "mail", include: JOB_READ_INCLUDE, req: reader },
      defaults,
    );
    expect(dto.data).toBe(record.data);
    expect(dto.returnValue).toBe(record.returnValue);

    const event: DriverEvent = {
      v: 1,
      ns: "api-serialize-copies",
      origin: "o",
      kind: "queue",
      type: "added",
      target: "mail",
      id: "1",
      at: 7,
      payload: { id: "1" },
    };
    expect(toEventDto(event, reader, defaults)!.payload).toBe(event.payload);
  });
});
