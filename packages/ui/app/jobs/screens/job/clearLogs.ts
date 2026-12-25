import type { JobState } from "../../api/types";

/** Why the button is disabled on an active job: the key of its message in `JOB_LOGS_TEXT`. */
export const CLEAR_LOGS_ACTIVE_REASON = "clearActive";

/** Why the button is disabled on a job whose log is empty: the key of its message in `JOB_LOGS_TEXT`. */
export const CLEAR_LOGS_EMPTY_REASON = "clearEmpty";

/** Why clearing is not possible: a key of `JOB_LOGS_TEXT`. */
export type ClearLogsBlocker =
  typeof CLEAR_LOGS_ACTIVE_REASON | typeof CLEAR_LOGS_EMPTY_REASON;

/**
 * Why clearing is not possible now, as the key of its message, or `null`
 * when it is: an active job is still writing its log (the API answers 409
 * `JOB_ACTIVE`), and an empty log has nothing to clear.
 */
export function clearLogsBlocker(
  state: JobState,
  total: number | null,
): ClearLogsBlocker | null {
  if (state === "active") {
    return CLEAR_LOGS_ACTIVE_REASON;
  }
  if (total === 0) {
    return CLEAR_LOGS_EMPTY_REASON;
  }
  return null;
}
