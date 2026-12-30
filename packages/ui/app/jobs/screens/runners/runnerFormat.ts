import type { ApiError } from "../../api/errors";
import type {
  RunnerInfoDto,
  RunnerListItemDto,
  RunnerScheduleDto,
  RunnerStatusDto,
  RunRecordDto,
} from "../../api/types";
import type { BadgeTone } from "../../../kit/components/Badge";
import { isApiError } from "../../api/errors";
import { getText } from "../../../kit/i18n";
import { formatNumber } from "../../format";
import { formatMs } from "../queues/duration";
import type { PlainKey, RUN_RECORD_TEXT } from "./text";
import { RUNNER_TEXT } from "./text";

/** How a runner status is shown. */
export interface RunnerBadge {
  /** The text. */
  label: string;
  /** Its colour. */
  tone: BadgeTone;
  /** What it means, as a tooltip. */
  hint: string;
}

/** A key of {@link RUNNER_TEXT} shown as it is. */
type RunnerKey = PlainKey<typeof RUNNER_TEXT>;

/** A badge before its words: the keys of its label and its hint. */
interface BadgeKeys {
  /** The label's key. */
  label: RunnerKey;
  /** Its colour. */
  tone: BadgeTone;
  /** The hint's key. */
  hint: RunnerKey;
}

/**
 * Display of each runner status. It is the INSTANCE's lifecycle, not whether
 * a run is in flight: `running` means started (its schedule armed in that
 * process), `idle` registered but not started (@bunnery/jobs runner/BunRunner.ts
 * `start()`/`stop()`). A run in flight is `isRunning`, shown separately.
 */
const RUNNER_STATUS: Readonly<Record<RunnerStatusDto, BadgeKeys>> = {
  idle: { label: "statusIdle", tone: "neutral", hint: "statusIdleHint" },
  running: {
    label: "statusRunning",
    tone: "success",
    hint: "statusRunningHint",
  },
  paused: { label: "statusPaused", tone: "warning", hint: "statusPausedHint" },
  stopped: {
    label: "statusStopped",
    tone: "danger",
    hint: "statusStoppedHint",
  },
};

/** The badge of a run in flight. */
const RUN_IN_FLIGHT: BadgeKeys = {
  label: "inFlight",
  tone: "info",
  hint: "inFlightHint",
};

/** The badge of an unpaused runner registered in another process. */
const NON_LOCAL_ACTIVE: BadgeKeys = {
  label: "active",
  tone: "neutral",
  hint: "activeHint",
};

/** A badge in the words of the locale shown. */
function badge(keys: BadgeKeys): RunnerBadge {
  const t = getText(RUNNER_TEXT);
  return { label: t(keys.label), tone: keys.tone, hint: t(keys.hint) };
}

/** How a runner status is shown: its words, colour and hint. */
export function runnerStatusBadge(status: RunnerStatusDto): RunnerBadge {
  return badge(RUNNER_STATUS[status]);
}

/** A run status's key in {@link RUN_RECORD_TEXT}, and its colour. */
export const RUN_STATUS: Readonly<
  Record<
    RunRecordDto["status"],
    { label: PlainKey<typeof RUN_RECORD_TEXT>; tone: BadgeTone }
  >
> = {
  running: { label: "statusRunning", tone: "info" },
  success: { label: "statusSuccess", tone: "success" },
  failed: { label: "statusFailed", tone: "danger" },
  timeout: { label: "statusTimeout", tone: "warning" },
  killed: { label: "statusKilled", tone: "danger" },
};

/** What started a run: its key in {@link RUN_RECORD_TEXT}. */
export const RUN_SOURCE = {
  schedule: "sourceSchedule",
  manual: "sourceManual",
  queued: "sourceQueued",
  resume: "sourceResume",
} as const satisfies Readonly<
  Record<RunRecordDto["source"], PlainKey<typeof RUN_RECORD_TEXT>>
>;

/** An instant as a stable, readable UTC string: `2026-09-18 03:00:00 UTC`. */
export function formatInstant(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/**
 * A schedule in words:
 * - `null` → "None: runs only when triggered"
 * - `{ cron, tz? }` → "Cron 0 3 * * * in Europe/London" (or "in the owner's local time")
 * - `{ every, anchor? }` → "Every 30s, aligned to …" (or "from when it started")
 * - `{ at }` → "Once, at …"
 */
export function describeSchedule(schedule: RunnerScheduleDto): string {
  const t = getText(RUNNER_TEXT);
  if (schedule === null) {
    return t("scheduleNone");
  }
  if ("cron" in schedule) {
    return schedule.tz === undefined
      ? t("scheduleCronLocal", { cron: schedule.cron })
      : t("scheduleCronZone", { cron: schedule.cron, tz: schedule.tz });
  }
  if ("every" in schedule) {
    const every = formatMs(schedule.every);
    return schedule.anchor === undefined
      ? t("scheduleEvery", { every })
      : t("scheduleEveryAligned", {
          every,
          anchor: formatInstant(schedule.anchor),
        });
  }
  return t("scheduleAt", { at: formatInstant(schedule.at) });
}

/** A runner's concurrency cap: absent means unlimited (JSON cannot carry `Infinity`). */
export function describeConcurrency(
  maxConcurrency: number | undefined,
): string {
  return maxConcurrency === undefined
    ? getText(RUNNER_TEXT)("unlimited")
    : formatNumber(maxConcurrency);
}

/** Whether triggers queue while busy, and how many may: "Yes, up to 100" / "No". */
export function describeQueueing(runner: RunnerInfoDto): string | null {
  const t = getText(RUNNER_TEXT);
  if (runner.queueRuns === undefined) {
    return runner.maxQueuedRuns === undefined
      ? null
      : t("queueUpTo", { max: runner.maxQueuedRuns });
  }
  if (!runner.queueRuns) {
    return t("queueNo");
  }
  return runner.maxQueuedRuns === undefined
    ? t("queueYes")
    : t("queueYesUpTo", { max: runner.maxQueuedRuns });
}

/**
 * The header's badges: the local instance's status (or, for a runner
 * registered in another process, paused or active from the shared flag), plus
 * "Run in flight" while a run executes anywhere.
 */
export function runnerBadges(runner: RunnerInfoDto): RunnerBadge[] {
  const badges: RunnerBadge[] = [
    badge(
      runner.local
        ? RUNNER_STATUS[runner.local.status]
        : runner.isPaused
          ? RUNNER_STATUS.paused
          : NON_LOCAL_ACTIVE,
    ),
  ];
  if (runner.isRunning || (runner.local?.activeRuns.length ?? 0) > 0) {
    badges.push(badge(RUN_IN_FLIGHT));
  }
  return badges;
}

/** Page sizes offered for history; those above `maxHistory` are dropped. */
export const HISTORY_LIMITS: readonly number[] = [10, 25, 50, 100, 200];

/** The API's default history size: `min(50, maxHistory)`. */
export function defaultHistoryLimit(maxHistory: number): number {
  return Math.max(1, Math.min(50, maxHistory));
}

/** The history sizes to offer: {@link HISTORY_LIMITS} up to `maxHistory`, plus the default and the cap itself. */
export function historyLimitOptions(maxHistory: number): number[] {
  const max = Math.max(1, maxHistory);
  return [
    ...new Set([
      ...HISTORY_LIMITS.filter((limit) => limit <= max),
      defaultHistoryLimit(max),
      max,
    ]),
  ].sort((a, b) => a - b);
}

/** Whether an error means the runner does not exist. */
export function isRunnerNotFound(error: unknown): error is ApiError {
  return isApiError(error) && error.code === "RUNNER_NOT_FOUND";
}

/** Whether an error means the caller may not read this runner (401/403). */
export function isRunnerDenied(error: unknown): error is ApiError {
  return isApiError(error) && error.isAuth;
}

/** A run's duration: its own `durationMs`, else the span it recorded. */
export function runDuration(run: RunRecordDto): string | null {
  const ms =
    run.durationMs ??
    (run.finishedAt === undefined ? undefined : run.finishedAt - run.startedAt);
  return ms === undefined ? null : formatMs(Math.max(0, ms));
}

/**
 * Orders the list: local runners first, then those registered in other
 * processes, each group in the order the API gave (local by registration,
 * the others sorted by id).
 */
export function orderRunners(
  items: readonly RunnerListItemDto[],
): RunnerListItemDto[] {
  return [
    ...items.filter((item) => item.isLocal),
    ...items.filter((item) => !item.isLocal),
  ];
}

/** The runners whose id or name contains `filter` (case-insensitive). */
export function filterRunners(
  items: readonly RunnerListItemDto[],
  filter: string,
): RunnerListItemDto[] {
  const needle = filter.trim().toLowerCase();
  if (!needle) {
    return [...items];
  }
  return items.filter(
    (item) =>
      item.id.toLowerCase().includes(needle) ||
      (item.name?.toLowerCase().includes(needle) ?? false),
  );
}

/** The runs newest first (the API's order already; a stable sort keeps ties as given). */
export function newestFirst(runs: readonly RunRecordDto[]): RunRecordDto[] {
  return [...runs].sort((a, b) => b.startedAt - a.startedAt);
}
