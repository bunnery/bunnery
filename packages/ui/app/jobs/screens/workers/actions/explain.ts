import { getText } from "../../../../kit/i18n";
import { ApiError, isApiError } from "../../../api/errors";
import { WORKER_ACTIONS_TEXT } from "./text";

/** One thing the UI asks of a worker. */
export type WorkerAction = "pause" | "resume" | "stop" | "start" | "configure";

/**
 * A worker error in the user's terms, or `null` to leave the API's own text.
 * The codes come from the management API's worker routes.
 */
export function explainWorkerError(
  error: ApiError,
  action: WorkerAction,
): string | null {
  const t = getText(WORKER_ACTIONS_TEXT);
  switch (error.code) {
    case "WORKER_NOT_FOUND":
      return t("notFound");
    case "WORKER_GONE":
      return t("gone");
    case "WORKER_STATE_CONFLICT":
      return t("stateConflict", { action });
    case "WORKER_NOT_CONTROLLABLE":
      return t("uncontrollable");
    case "WORKER_PERSISTENCE_NOT_ALLOWED":
      return t("persistenceNotAllowed");
    case "CONTROL_CONTENDED":
      return t("contended");
    case "CONFIG_NOT_ALLOWED":
      return t("configNotAllowed");
    default:
      return null;
  }
}

/**
 * The error to show in a dialog: an `ApiError` whose detail is the
 * explanation when there is one (its code, status and context kept), else the
 * error unchanged.
 */
export function explained<TError>(
  error: TError,
  action: WorkerAction,
): TError | ApiError {
  if (!isApiError(error)) {
    return error;
  }
  const detail = explainWorkerError(error, action);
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
