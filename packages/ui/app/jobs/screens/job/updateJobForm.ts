import type { JobState, UpdateJobBody } from "../../api/types";
import type { JsonEditorState } from "../../../kit/components/jsonParse";
import { getText } from "../../../kit/i18n";
import { JOB_FORM_TEXT, UPDATE_JOB_TEXT } from "./text";

/** What the form holds. */
export interface UpdateJobForm {
  /** Whether the data is being replaced. */
  changeData: boolean;
  /** The data editor's state. */
  data: JsonEditorState;
  /** The new priority, or `undefined` to keep it. */
  priority: number | undefined;
  /** The new run time (epoch ms), or `undefined` to keep it. */
  runAt: number | undefined;
  /** Whether the change is conditional on the job's state. */
  conditional: boolean;
  /** The states it is conditional on. */
  onlyIn: JobState[];
}

/** Client-side problems with an {@link UpdateJobForm}, keyed like the API's field errors. */
export type UpdateJobErrors = Partial<
  Record<"form" | "data" | "priority" | "runAt" | "onlyIn", string>
>;

/**
 * Checks the form the way the API would, so the common mistakes never make a
 * round trip: at least one of data, priority or run time, valid JSON within
 * the size limit, a finite priority, and at least one state when the change
 * is conditional.
 */
export function validateUpdateForm(form: UpdateJobForm): UpdateJobErrors {
  const t = getText(UPDATE_JOB_TEXT);
  const field = getText(JOB_FORM_TEXT);
  const errors: UpdateJobErrors = {};
  if (
    !form.changeData &&
    form.priority === undefined &&
    form.runAt === undefined
  ) {
    errors.form = t("nothingChanged");
  }
  if (form.changeData) {
    if (form.data.error) {
      errors.data = field("dataInvalid");
    } else if (form.data.overLimit) {
      errors.data = field("dataTooLarge");
    } else if (form.data.value === undefined) {
      errors.data = t("dataMissing");
    }
  }
  if (form.priority !== undefined && !Number.isFinite(form.priority)) {
    errors.priority = field("number");
  }
  if (form.conditional && form.onlyIn.length === 0) {
    errors.onlyIn = t("noState");
  }
  return errors;
}

/** The request body for a valid {@link UpdateJobForm}. */
export function updateBody(form: UpdateJobForm): UpdateJobBody {
  return {
    ...(form.changeData ? { data: form.data.value } : {}),
    ...(form.priority === undefined ? {} : { priority: form.priority }),
    ...(form.runAt === undefined ? {} : { runAt: form.runAt }),
    ...(form.conditional ? { onlyIn: form.onlyIn } : {}),
  };
}
