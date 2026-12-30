import type { ApiClient } from "./client";
import type {
  ClearRunnerHistoryResultDto,
  KillResultDto,
  KillRunnerBody,
  RunnerConfigBody,
  RunnerConfigDto,
  RunnerPausedDto,
  ScheduleResultDto,
  ScheduleRunnerBody,
  TriggerOutcomeDto,
  TriggerRunnerBody,
} from "./types";
import { segment } from "./client";
import { typedModule } from "./typedModule";

/**
 * The runner writes. After any of them, invalidate
 * `runnerInvalidations(id)` from `./runners`.
 *
 * Bodiless POSTs (pause, resume without `triggerNow`, stats reset) still
 * carry `Content-Type: application/json`: the client adds it to every
 * POST/PUT/PATCH, which the API's JSON rule requires.
 */

/** The API path of a runner, plus a suffix. */
function base(id: string, suffix: string): string {
  return `/runners/${segment(id)}${suffix}`;
}

/** `POST /runners/:runner/trigger`: 202 started/queued, 200 skipped (both resolve). Sends no body when `body` is empty. */
export async function triggerRunner(
  api: ApiClient,
  id: string,
  body: TriggerRunnerBody = {},
): Promise<TriggerOutcomeDto> {
  const { dataOf, typedApi } = await typedModule();
  const hasBody = body.force !== undefined || body.args !== undefined;
  return dataOf(
    typedApi(api).client.post("/runners/:runner/trigger", {
      params: { runner: id },
      body: hasBody ? body : undefined,
    }),
    base(id, "/trigger"),
  );
}

/** `POST /runners/:runner/pause` (bodiless). */
export async function pauseRunner(
  api: ApiClient,
  id: string,
): Promise<RunnerPausedDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.post("/runners/:runner/pause", {
      params: { runner: id },
    }),
    base(id, "/pause"),
  );
}

/** `POST /runners/:runner/resume`; bodiless unless `triggerNow`. */
export async function resumeRunner(
  api: ApiClient,
  id: string,
  triggerNow = false,
): Promise<RunnerPausedDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.post("/runners/:runner/resume", {
      params: { runner: id },
      body: triggerNow ? { triggerNow: true } : undefined,
    }),
    base(id, "/resume"),
  );
}

/** `PUT /runners/:runner/schedule`; `null` unschedules. */
export async function rescheduleRunner(
  api: ApiClient,
  id: string,
  schedule: ScheduleRunnerBody["schedule"],
): Promise<ScheduleResultDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.put("/runners/:runner/schedule", {
      params: { runner: id },
      body: { schedule } satisfies ScheduleRunnerBody,
    }),
    base(id, "/schedule"),
  );
}

/** `POST /runners/:runner/kill`: 202 at once, or 200 once settled with `wait`. Local runners only. */
export async function killRunner(
  api: ApiClient,
  id: string,
  body: KillRunnerBody = {},
): Promise<KillResultDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.post("/runners/:runner/kill", {
      params: { runner: id },
      body: Object.keys(body).length > 0 ? body : undefined,
    }),
    base(id, "/kill"),
  );
}

/**
 * `PUT /runners/:runner/config`: a **merge patch** of the runner's executor
 * and overlap settings. A key left out is untouched; `null` clears that
 * override, so the runner goes back to what its own code asked for. Answers
 * the configuration after the write, whose `appliedSeq` may still trail
 * `seq` until an owner adopts it.
 */
export async function configureRunner(
  api: ApiClient,
  id: string,
  body: RunnerConfigBody,
): Promise<RunnerConfigDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.put("/runners/:runner/config", {
      params: { runner: id },
      body,
    }),
    base(id, "/config"),
  );
}

/** `DELETE /runners/:runner/config`: drops every override at once, back to the runner's code. */
export async function resetRunnerConfig(
  api: ApiClient,
  id: string,
): Promise<RunnerConfigDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.delete("/runners/:runner/config", {
      params: { runner: id },
    }),
    base(id, "/config"),
  );
}

/** `POST /runners/:runner/stats/reset` (bodiless, 204). Local runners only. */
export async function resetRunnerStats(
  api: ApiClient,
  id: string,
): Promise<void> {
  const { dataOf, typedApi } = await typedModule();
  await dataOf(
    typedApi(api).client.post("/runners/:runner/stats/reset", {
      params: { runner: id },
    }),
    base(id, "/stats/reset"),
  );
}

/**
 * `DELETE /runners/:runner/history`: removes every finished run (record and
 * log) and keeps each run still in progress, naming them in `kept`. Works for
 * a runner registered in another process; the lifetime counters are
 * untouched (that is {@link resetRunnerStats}).
 */
export async function clearRunnerHistory(
  api: ApiClient,
  id: string,
): Promise<ClearRunnerHistoryResultDto> {
  const { dataOf, typedApi } = await typedModule();
  return dataOf(
    typedApi(api).client.delete("/runners/:runner/history", {
      params: { runner: id },
    }),
    base(id, "/history"),
  );
}
