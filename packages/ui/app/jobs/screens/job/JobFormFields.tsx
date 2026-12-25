import type { ReactNode } from "react";
import type { AddJobField, AddJobForm, AddJobTiming } from "./addJobForm";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { MAX_JOB_ID_LENGTH } from "../../api/contract";
import { jobKeys, listDefinitions } from "../../api/jobs";
import { Field } from "../../../kit/components/Field";
import {
  DateTimeInput,
  NumberInput,
  Select,
  TextInput,
} from "../../../kit/components/inputs";
import { JsonEditor } from "../../../kit/components/JsonEditor";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { JOB_FORM_TEXT } from "./text";

/**
 * The fields of one job to add, shared by the add-job dialog and each job of
 * the add-flow dialog: its name, its data and its options.
 */

/** The timing choices, each with the key of its label in {@link JOB_FORM_TEXT}. */
const TIMING_OPTIONS = [
  { value: "now", label: "timingNow" },
  { value: "delay", label: "timingDelay" },
  { value: "runAt", label: "timingRunAt" },
] as const satisfies readonly {
  value: AddJobTiming;
  label: keyof typeof JOB_FORM_TEXT.messages;
}[];

/**
 * Select values that cannot be job names: "nothing picked yet" is the empty
 * value (no job is named "", and it makes the prompt the select's empty
 * first option, BU-placeholders), and "type another name" one @bunnery/jobs
 * refuses in a name (control characters; no sane name starts with NUL).
 */
const PICK_NAME = "";
/** See {@link PICK_NAME}. */
const OTHER_NAME = "\u0000other";

/** Props of {@link JobNameField}. */
export interface JobNameFieldProps {
  /** The chosen name. */
  value: string;
  /** Called with a new name. */
  onChange: (name: string) => void;
  /** The error to show under it. */
  error: ReactNode;
  /** `MetaDto.addableNames`: `null` for any name. */
  addableNames: string[] | null;
}

/**
 * The name picker: the allowed names when the API lists them; otherwise the
 * defined names (from `/definitions`) plus free text, since any name goes.
 */
export function JobNameField({
  value,
  onChange,
  error,
  addableNames,
}: JobNameFieldProps) {
  const t = useText(JOB_FORM_TEXT);
  const api = useApiClient();
  const canDefinitions = useCan("definitions.list");
  const anyName = addableNames === null;
  const definitions = useQuery({
    queryKey: jobKeys.definitions(),
    queryFn: ({ signal }) => listDefinitions(api, signal),
    enabled: anyName && canDefinitions,
    staleTime: 60_000,
  });
  const [typing, setTyping] = useState(false);

  if (!anyName) {
    return (
      <Field
        label={t("name")}
        required
        error={error}
      >
        <Select
          placeholder={t("chooseName")}
          options={[
            { value: "", label: t("pickName"), disabled: true },
            ...addableNames.map((name) => ({ value: name })),
          ]}
          value={value}
          onChange={onChange}
        />
      </Field>
    );
  }

  const defined = definitions.data?.items.map((item) => item.name) ?? [];
  const freeText = typing || defined.length === 0;
  return (
    <>
      {defined.length > 0 && (
        <Field
          label={t("name")}
          required
          hint={t("nameHintDefined")}
          error={freeText ? undefined : error}
        >
          <Select
            placeholder={t("chooseName")}
            options={[
              { value: PICK_NAME, label: t("pickName"), disabled: true },
              ...defined.map((name) => ({ value: name })),
              { value: OTHER_NAME, label: t("otherName") },
            ]}
            value={
              freeText
                ? OTHER_NAME
                : defined.includes(value)
                  ? value
                  : PICK_NAME
            }
            onChange={(chosen) => {
              if (chosen === OTHER_NAME) {
                setTyping(true);
                onChange("");
              } else {
                setTyping(false);
                onChange(chosen);
              }
            }}
          />
        </Field>
      )}
      {freeText && (
        <Field
          label={defined.length > 0 ? t("anotherName") : t("name")}
          required
          hint={defined.length > 0 ? undefined : t("nameHintAny")}
          error={error}
        >
          <TextInput
            placeholder={t("namePlaceholder")}
            value={value}
            onChange={onChange}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      )}
    </>
  );
}

/** Props of {@link JobDataField}. */
export interface JobDataFieldProps {
  /** The editor's text. */
  value: string;
  /** Called with the editor's new state. */
  onChange: (data: AddJobForm["data"]) => void;
  /** The error to show under it. */
  error: ReactNode;
  /** `limits.maxJobDataBytes`, metered as the data is typed. */
  maxBytes: number;
  /** Visible rows. Defaults to 8. */
  rows?: number;
}

/** The job's data, as JSON (`null` allowed). */
export function JobDataField({
  value,
  onChange,
  error,
  maxBytes,
  rows = 8,
}: JobDataFieldProps) {
  const t = useText(JOB_FORM_TEXT);
  return (
    <Field
      label={t("data")}
      required
      hint={t("dataHint")}
      error={error}
    >
      <JsonEditor
        placeholder={t("dataPlaceholder")}
        value={value}
        onChange={onChange}
        maxBytes={maxBytes}
        rows={rows}
      />
    </Field>
  );
}

/** Props of {@link JobOptionsFields}. */
export interface JobOptionsFieldsProps {
  /** The form whose options are shown. */
  form: AddJobForm;
  /** Called with the fields that changed. */
  patch: (next: Partial<AddJobForm>) => void;
  /** The error to show under a field, if any. */
  fieldError: (field: AddJobField) => ReactNode;
  /** The run-time input's own problem (out of range, unparseable), or `undefined` once it has none. */
  onRunAtProblem: (problem: string | undefined) => void;
}

/** The options `POST /queues/:queue/jobs` accepts, in a fieldset of their own. */
export function JobOptionsFields({
  form,
  patch,
  fieldError,
  onRunAtProblem,
}: JobOptionsFieldsProps) {
  const t = useText(JOB_FORM_TEXT);
  const timingOptions = useMemo(
    () =>
      TIMING_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.label),
      })),
    [t],
  );
  return (
    <fieldset className="job-form-options">
      <legend>{t("options")}</legend>
      <Field
        label={t("jobId")}
        hint={t("jobIdHint", { max: MAX_JOB_ID_LENGTH })}
        error={fieldError("opts.jobId")}
      >
        <TextInput
          placeholder={t("jobIdPlaceholder")}
          value={form.jobId}
          onChange={(jobId) => patch({ jobId })}
          maxLength={MAX_JOB_ID_LENGTH}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      <Field
        label={t("priority")}
        hint={t("priorityHint")}
        error={fieldError("opts.priority")}
      >
        <NumberInput
          placeholder={t("priorityPlaceholder")}
          value={form.priority}
          onChange={(priority) => patch({ priority })}
          step="any"
        />
      </Field>
      <Field label={t("run")}>
        <Select
          alwaysSet
          options={timingOptions}
          value={form.timing}
          onChange={(timing) => patch({ timing })}
        />
      </Field>
      {form.timing === "delay" && (
        <Field
          label={t("delay")}
          required
          error={fieldError("opts.delay")}
        >
          <NumberInput
            placeholder={t("delayPlaceholder")}
            value={form.delay}
            onChange={(delay) => patch({ delay })}
            min={0}
          />
        </Field>
      )}
      {form.timing === "runAt" && (
        <Field
          label={t("runAt")}
          required
          error={fieldError("opts.runAt")}
        >
          <DateTimeInput
            value={form.runAt}
            onChange={(runAt) => patch({ runAt })}
            onProblem={onRunAtProblem}
          />
        </Field>
      )}
      <Field
        label={t("attempts")}
        hint={t("attemptsHint")}
        error={fieldError("opts.attempts")}
      >
        <NumberInput
          placeholder={t("attemptsPlaceholder")}
          value={form.attempts}
          onChange={(attempts) => patch({ attempts })}
          min={1}
        />
      </Field>
      <Field
        label={t("backoff")}
        hint={t("backoffHint")}
        error={fieldError("opts.backoff")}
      >
        <NumberInput
          placeholder={t("backoffPlaceholder")}
          value={form.backoff}
          onChange={(backoff) => patch({ backoff })}
          min={0}
        />
      </Field>
      <Field
        label={t("timeout")}
        hint={t("timeoutHint")}
        error={fieldError("opts.timeout")}
      >
        <NumberInput
          placeholder={t("timeoutPlaceholder")}
          value={form.timeout}
          onChange={(timeout) => patch({ timeout })}
          min={0}
        />
      </Field>
    </fieldset>
  );
}
