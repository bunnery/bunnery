import type { TriggerOutcomeDto } from "../../../api/types";
import type { PlainKey } from "../text";
import { ApiError, isApiError } from "../../../api/errors";
import { getText } from "../../../../kit/i18n";
import { RUNNER_ACTIONS_TEXT, RUNNER_TRIGGER_TEXT } from "./text";

/** Why a trigger was skipped. */
export type SkipReason = Extract<
  TriggerOutcomeDto,
  { outcome: "skipped" }
>["reason"];

/**
 * A skipped trigger's reason, as its key in {@link RUNNER_TRIGGER_TEXT}.
 * Verified against `BunRunner.trigger()` / `RunnerController.trigger()`:
 * `busy`, `lock-held` and `max-concurrency` are skips only because the runner
 * does not queue triggers (`queueRuns: false`); with queueing on they come
 * back `queued`.
 */
export const SKIP_REASONS = {
  paused: "skipPaused",
  busy: "skipBusy",
  "lock-held": "skipLockHeld",
  "max-concurrency": "skipMaxConcurrency",
  "queue-full": "skipQueueFull",
  stopped: "skipStopped",
  "fire-claimed": "skipFireClaimed",
} as const satisfies Readonly<
  Record<SkipReason, PlainKey<typeof RUNNER_TRIGGER_TEXT>>
>;

/** A skipped trigger's reason in words; a reason this build does not know reads as itself. */
export function skipReasonText(reason: string): string {
  const key = (SKIP_REASONS as Readonly<Record<string, SkipKey | undefined>>)[
    reason
  ];
  return key === undefined ? reason : getText(RUNNER_TRIGGER_TEXT)(key);
}

/** A key of {@link SKIP_REASONS}' words. */
type SkipKey = (typeof SKIP_REASONS)[SkipReason];

/** A runner write whose failures get a plain-language explanation. */
export type RunnerAction =
  | "trigger"
  | "pause"
  | "resume"
  | "reschedule"
  | "kill"
  | "resetStats"
  | "clearHistory"
  | "configure";

/**
 * The plain-language explanation of a failed runner write, or `null` when
 * the API's own detail says it well enough.
 */
export function explainRunnerError(
  error: ApiError,
  action: RunnerAction,
): string | null {
  const t = getText(RUNNER_ACTIONS_TEXT);
  switch (error.code) {
    case "RUNNER_NOT_LOCAL":
      // What each local-only action does, else what any other needs.
      return action === "kill"
        ? t("notLocalKill")
        : action === "resetStats"
          ? t("notLocalResetStats")
          : t("notLocalOther");
    case "RUN_NOT_FOUND":
      return t("runNotFound");
    case "RUNNER_STOPPED":
      return t("runnerStopped");
    case "ARGS_NOT_ALLOWED":
      return t("argsNotAllowed");
    case "RUNNER_NOT_CONFIGURABLE":
      return t("notConfigurable");
    case "CONFIG_NOT_ALLOWED":
      return t("configNotAllowed");
    case "RUNNER_NOT_FOUND":
      return action === "clearHistory"
        ? t("runnerNotFoundClear")
        : t("runnerNotFound");
    default:
      return null;
  }
}

/**
 * The error to show in a dialog: an `ApiError` whose detail is the
 * explanation when there is one (code, status and context kept), else the
 * error unchanged.
 */
export function explained(error: unknown, action: RunnerAction): unknown {
  if (!isApiError(error)) {
    return error;
  }
  const detail = explainRunnerError(error, action);
  if (detail === null) {
    return error;
  }
  return new ApiError({
    kind: error.kind,
    status: error.status,
    code: error.code,
    title: error.title,
    detail,
    type: error.type,
    issues: error.issues,
    context: error.context,
    instance: error.instance,
    cause: error,
  });
}

/** The success toast of a history clear: how many runs went, and how many in progress were kept. */
export function clearHistoryMessage(removed: number, kept: readonly string[]) {
  const t = getText(RUNNER_ACTIONS_TEXT);
  return kept.length > 0
    ? t("clearedKept", { removed, kept: kept.length })
    : t("cleared", { removed });
}
