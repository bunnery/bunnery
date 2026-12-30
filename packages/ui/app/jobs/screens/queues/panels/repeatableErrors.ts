import type { JsonEditorState } from "../../../../kit/components/jsonParse";
import { getText } from "../../../../kit/i18n";
import { ApiError, isApiError } from "../../../api/errors";
import { REPEATABLES_TEXT } from "./text";

/**
 * A failed change to one repeat series (disable, enable, edit), with a 404
 * `REPEATABLE_NOT_FOUND` explained in plain words. Anything else is returned
 * unchanged.
 */
export function explainSeriesError<TError>(
  error: TError,
  key: string,
): TError | ApiError {
  if (!isApiError(error) || error.code !== "REPEATABLE_NOT_FOUND") {
    return error;
  }
  return new ApiError({
    kind: error.kind,
    status: error.status,
    code: error.code,
    title: error.title,
    detail: getText(REPEATABLES_TEXT)("seriesGone", { key }),
    type: error.type,
    issues: error.issues,
    context: error.context,
    instance: error.instance,
    cause: error,
  });
}

/**
 * What is wrong with the edited data before it is sent, or `undefined`: valid
 * JSON within the API's size limit. `null` is a payload like any other.
 */
export function repeatableDataProblem(
  data: JsonEditorState,
): string | undefined {
  const t = getText(REPEATABLES_TEXT);
  if (data.error) {
    return t("dataInvalid");
  }
  if (data.overLimit) {
    return t("dataTooLarge");
  }
  if (data.value === undefined) {
    return t("dataMissing");
  }
  return undefined;
}
