import type { JobState } from "../../api/types";
import { JOB_STATES } from "../../api/contract";
import { ApiError, isApiError } from "../../api/errors";
import { getText } from "../../../kit/i18n";
import { JOB_ERRORS_TEXT } from "./text";
import { STATE_TEXT, stateLabel } from "../../components/stateText";
import { isOneOf } from "../../oneOf";

/** A job action whose failures get a plain-language explanation. */
export type JobAction =
  "retry" | "promote" | "remove" | "update" | "add" | "fail" | "clearLogs";

/** The job's state from a problem's `context.state`, when it names one. */
export function conflictState(error: ApiError): JobState | null {
  const state = error.context.state;
  return typeof state === "string" && isOneOf(JOB_STATES, state) ? state : null;
}

/**
 * The plain-language explanation of a failed job action, or `null` when the
 * API's own detail says it well enough.
 */
export function explainJobError(
  error: ApiError,
  action: JobAction,
): string | null {
  const t = getText(JOB_ERRORS_TEXT);
  const ts = getText(STATE_TEXT);
  switch (error.code) {
    case "JOB_ACTIVE":
      return action === "clearLogs" ? t("activeClearLogs") : t("activeRemove");
    case "JOB_STATE_CONFLICT": {
      const state = conflictState(error);
      if (action === "fail" && state === "active") {
        // The API buries an active job only under the lock it read it with.
        return t("failReclaimed");
      }
      return state
        ? t("conflictIn", {
            action,
            state: stateLabel(ts, state).toLowerCase(),
          })
        : t("conflictElsewhere", { action });
    }
    case "JOB_NOT_FOUND":
      return t("notFound");
    case "NAME_NOT_ADDABLE": {
      const name = error.context.name;
      return typeof name === "string"
        ? t("nameNotAddable", { name })
        : t("nameNotAddableUnknown");
    }
    case "SERIALIZATION":
      return t("serialization");
    default:
      return null;
  }
}

/**
 * The same error with its detail replaced by the explanation, so a toast or
 * a `ProblemBanner` reads it while keeping the code, status and context.
 * Anything that is not an `ApiError`, or has no better explanation, is
 * returned unchanged.
 */
export function friendlyJobError<TError>(
  error: TError,
  action: JobAction,
): TError | ApiError {
  if (!isApiError(error)) {
    return error;
  }
  const detail = explainJobError(error, action);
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

/** Runs an API call, rethrowing its failure through {@link friendlyJobError}. */
export async function withFriendlyErrors<T>(
  action: JobAction,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw friendlyJobError(error, action);
  }
}
