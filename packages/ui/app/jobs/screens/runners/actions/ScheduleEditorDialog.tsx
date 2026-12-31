import type { FormEvent, ReactNode } from "react";
import type { ScheduleRunnerBody } from "../../../api/types";
import type {
  IntervalUnit,
  ScheduleErrors,
  ScheduleField,
  ScheduleForm,
  ScheduleMode,
} from "./schedule";
import type { PlainKey } from "../text";
import type { RunnerDialogProps } from "./TriggerDialog";
import { useId, useMemo, useState } from "react";
import { rescheduleRunner } from "../../../api/runnerActions";
import { runnerInvalidations } from "../../../api/runners";
import { Button } from "../../../../kit/components/Button";
import { Dialog } from "../../../../kit/components/Dialog";
import { Field } from "../../../../kit/components/Field";
import {
  DateTimeInput,
  NumberInput,
  Select,
  TextInput,
} from "../../../../kit/components/inputs";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { RelativeTime } from "../../../components/RelativeTime";
import { useToast } from "../../../../kit/components/toast";
import { useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { useFieldProblems } from "../../../hooks/useFieldProblems";
import { useDescribeJobsProblems } from "../../../problemWords";
import { useNow } from "../../../hooks/useNow";
import { explained } from "./explain";
import {
  formFromSchedule,
  invalidScheduleErrors,
  MAX_CRON_LENGTH,
  MAX_TZ_LENGTH,
  scheduleBody,
  scheduleFieldErrors,
  supportedTimeZones,
  validateScheduleForm,
} from "./schedule";
import { RUNNER_SCHEDULE_TEXT } from "./text";

/** The modes, as the radio group offers them. */
const MODES: readonly { value: ScheduleMode; label: ScheduleKey }[] = [
  { value: "cron", label: "modeCron" },
  { value: "every", label: "modeEvery" },
  { value: "at", label: "modeOnce" },
  { value: "none", label: "modeNone" },
];

/** Units of the interval. */
const UNITS: readonly { value: IntervalUnit; label: ScheduleKey }[] = [
  { value: "seconds", label: "unitSeconds" },
  { value: "minutes", label: "unitMinutes" },
  { value: "hours", label: "unitHours" },
];

/** A key of {@link RUNNER_SCHEDULE_TEXT} shown as it is. */
type ScheduleKey = PlainKey<typeof RUNNER_SCHEDULE_TEXT>;

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/**
 * `PUT /runners/:runner/schedule`: a cron expression (+ time zone), an
 * interval (+ anchor), a one-off time, or none (manual only). Prefilled from
 * the stored schedule; the success toast shows when it next fires, from the
 * response.
 */
export function ScheduleEditorDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_SCHEDULE_TEXT);
  const api = useApiClient();
  const toast = useToast();
  const formId = useId();
  const zonesId = useId();
  const zones = useMemo(() => supportedTimeZones(), []);
  const now = useNow();
  const [form, setForm] = useState<ScheduleForm>(() =>
    formFromSchedule(runner.schedule),
  );
  const [submitted, setSubmitted] = useState(false);
  // A field's problem clears as the field unmounts, so only the shown mode's
  // times can hold the form back.
  const times = useFieldProblems<"anchor" | "at">();
  const patch = (next: Partial<ScheduleForm>) =>
    setForm((current) => ({ ...current, ...next }));

  const save = useApiMutation({
    mutationFn: (schedule: ScheduleRunnerBody["schedule"]) =>
      rescheduleRunner(api, runner.id, schedule),
    onSuccess: (result) => {
      const next = result.nextRunAt;
      const nextAt = next === null ? null : <RelativeTime value={next} />;
      toast.success(
        t(result.schedule === null ? "unscheduled" : "rescheduled", {
          runner: runner.id,
        }),
        {
          description:
            next === null ? (
              t("noNextRun")
            ) : (
              <span data-testid="schedule-next-run">
                {t.rich("nextRun", { time: () => nextAt })}
              </span>
            ),
        },
      );
      onClose();
    },
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });

  const describe = useDescribeJobsProblems();
  const clientErrors: ScheduleErrors = submitted
    ? validateScheduleForm(form, zones)
    : {};
  const server = scheduleFieldErrors(
    { ...save.fieldErrors, ...invalidScheduleErrors(save.error, describe) },
    form.mode,
  );
  const fieldError = (field: ScheduleField): ReactNode =>
    (field === "anchor" || field === "at"
      ? times.problems[field]
      : undefined) ??
    clientErrors[field] ??
    server.fields[field];
  const hasServerFieldError = Object.keys(server.fields).length > 0;
  // An INVALID_SCHEDULE without issues (an API from before they were sent)
  // names no field, so it falls through to the banner. So does an issue no
  // field shows (`unplacedIssues`), as the whole problem, which lists it.
  const unplaced = save.unplacedIssues.length > 0;
  const other = unplaced ? undefined : server.other;
  const bannerError =
    save.error && (!hasServerFieldError || unplaced)
      ? typeof other === "string"
        ? new Error(other)
        : explained(save.error, "reschedule")
      : null;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (
      times.blocked ||
      Object.keys(validateScheduleForm(form, zones)).length > 0
    ) {
      return;
    }
    save.mutate(scheduleBody(form));
  };

  const close = () => {
    if (!save.isPending) {
      onClose();
    }
  };

  const atInPast = form.at !== undefined && form.at <= now;

  return (
    <Dialog
      open
      onClose={close}
      title={t.rich("title", {
        runner: runner.id,
        code: codeTag,
      })}
      description={t("description")}
      size="md"
      closeOnEscape={!save.isPending}
      closeOnBackdrop={!save.isPending}
      footer={
        <>
          <Button
            onClick={close}
            disabled={save.isPending}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={save.isPending || times.blocked}
            aria-busy={save.isPending || undefined}
          >
            {save.isPending ? t("saving") : t("save")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="runner-form"
        onSubmit={onSubmit}
        noValidate
      >
        <fieldset className="schedule-modes">
          <legend>{t("legend")}</legend>
          {MODES.map((mode) => (
            <label
              key={mode.value}
              className="schedule-mode"
            >
              <input
                type="radio"
                name={`${formId}-mode`}
                value={mode.value}
                checked={form.mode === mode.value}
                onChange={() => patch({ mode: mode.value })}
              />
              {t(mode.label)}
            </label>
          ))}
        </fieldset>

        {form.mode === "cron" && (
          <>
            <Field
              label={t("cron")}
              required
              hint={t("cronHint")}
              error={fieldError("cron")}
            >
              <TextInput
                value={form.cron}
                onChange={(cron) => patch({ cron })}
                maxLength={MAX_CRON_LENGTH}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("cronPlaceholder")}
              />
            </Field>
            <Field
              label={t("tz")}
              hint={t("tzHint")}
              error={fieldError("tz")}
            >
              <TextInput
                placeholder={t("tzPlaceholder")}
                value={form.tz}
                onChange={(tz) => patch({ tz })}
                maxLength={MAX_TZ_LENGTH}
                autoComplete="off"
                spellCheck={false}
                list={zones ? zonesId : undefined}
              />
            </Field>
            {zones && (
              <datalist id={zonesId}>
                {zones.map((zone) => (
                  <option
                    key={zone}
                    value={zone}
                  />
                ))}
              </datalist>
            )}
          </>
        )}

        {form.mode === "every" && (
          <>
            <div className="runner-form-row">
              <Field
                label={t("interval")}
                required
                error={fieldError("every")}
              >
                <NumberInput
                  placeholder={t("intervalPlaceholder")}
                  value={form.everyAmount}
                  onChange={(everyAmount) => patch({ everyAmount })}
                  min={0}
                  step="any"
                />
              </Field>
              <Field label={t("unit")}>
                <Select
                  alwaysSet
                  options={UNITS.map((unit) => ({
                    value: unit.value,
                    label: t(unit.label),
                  }))}
                  value={form.everyUnit}
                  onChange={(everyUnit) => patch({ everyUnit })}
                />
              </Field>
            </div>
            <Field
              label={t("anchor")}
              hint={t("anchorHint")}
              error={fieldError("anchor")}
            >
              <DateTimeInput
                value={form.anchor}
                onChange={(anchor) => patch({ anchor })}
                onProblem={(problem) => times.report("anchor", problem)}
                withSeconds
              />
            </Field>
          </>
        )}

        {form.mode === "at" && (
          <Field
            label={t("runAt")}
            required
            hint={atInPast ? t("runAtPast") : t("runAtHint")}
            error={fieldError("at")}
          >
            <DateTimeInput
              value={form.at}
              onChange={(at) => patch({ at })}
              onProblem={(problem) => times.report("at", problem)}
              withSeconds
            />
          </Field>
        )}

        {form.mode === "none" && (
          <p
            className="runner-note"
            role="note"
          >
            {t("noneNote")}
          </p>
        )}

        {bannerError !== null && <ProblemBanner error={bannerError} />}
      </form>
    </Dialog>
  );
}
