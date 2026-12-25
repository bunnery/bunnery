import type { WorkerConfigKey } from "../../../api/contract";
import type { WorkerDto } from "../../../api/types";
import { WORKER_CONFIG_KEYS } from "../../../api/contract";

/**
 * Each setting's one-line hint in `WORKER_CONFIG_TEXT`: under its input in
 * the Settings dialog, and as the title of its row on the worker page.
 */
export const SETTING_HINT_KEYS = {
  concurrency: "hintConcurrency",
  pollInterval: "hintPollInterval",
  maxBlock: "hintMaxBlock",
  lockDuration: "hintLockDuration",
  heartbeatInterval: "hintHeartbeatInterval",
  stalledInterval: "hintStalledInterval",
  maxStalledCount: "hintMaxStalledCount",
  reportInterval: "hintReportInterval",
  drainDelay: "hintDrainDelay",
  endpointMaxInFlight: "hintEndpointMaxInFlight",
  endpointBatch: "hintEndpointBatch",
  endpointTimeout: "hintEndpointTimeout",
} as const satisfies Record<WorkerConfigKey, string>;

/** Why a derived setting has the value it has: its message in `WORKER_CONFIG_TEXT`, its row's note. */
export const DERIVED_HINT_KEYS = {
  heartbeatInterval: "derivedHint",
  endpointMaxInFlight: "derivedEndpointMaxInFlight",
  endpointTimeout: "derivedEndpointTimeout",
} as const satisfies Partial<Record<WorkerConfigKey, string>>;

/** The settings only a worker on a remote executor has. */
const ENDPOINT_SETTINGS: ReadonlySet<WorkerConfigKey> = new Set([
  "endpointMaxInFlight",
  "endpointBatch",
  "endpointTimeout",
]);

/**
 * The settings a worker has, in order: every one, except the remote
 * executor's three for a worker that runs its jobs anywhere else.
 */
export function settingsOf(worker: WorkerDto | undefined): WorkerConfigKey[] {
  const remote =
    worker?.target?.kind === "endpoint" ||
    [...ENDPOINT_SETTINGS].some(
      (setting) => worker?.config?.effective[setting] !== undefined,
    );
  return WORKER_CONFIG_KEYS.filter(
    (setting) => remote || !ENDPOINT_SETTINGS.has(setting),
  );
}

/** A derived setting's note in `WORKER_CONFIG_TEXT` (a third of lockDuration's for any setting not listed). */
export function derivedHintKey(
  setting: WorkerConfigKey,
): (typeof DERIVED_HINT_KEYS)[keyof typeof DERIVED_HINT_KEYS] {
  return Object.hasOwn(DERIVED_HINT_KEYS, setting)
    ? DERIVED_HINT_KEYS[setting as keyof typeof DERIVED_HINT_KEYS]
    : "derivedHint";
}
