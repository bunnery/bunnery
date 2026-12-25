import type { WorkerConfigKey } from "../../../api/contract";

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
} as const satisfies Record<WorkerConfigKey, string>;
