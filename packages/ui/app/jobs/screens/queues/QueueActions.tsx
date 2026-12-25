import type { CleanQueueBody, RetryAllBody } from "../../api/types";
import type { DurationUnit } from "./duration";
import { useState } from "react";
import { isApiError } from "../../api/errors";
import {
  cleanQueue,
  drainQueue,
  mutationInvalidations,
  pauseQueue,
  resumeQueue,
  retryAllJobs,
} from "../../api/queues";
import { Button } from "../../../kit/components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../../kit/components/Field";
import {
  Checkbox,
  NumberInput,
  Select,
  TextInput,
} from "../../../kit/components/inputs";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useMeta } from "../../meta/hooks";
import { toMs } from "./duration";
import { useCanMutate } from "./gating";
import { listIds } from "./queueFormat";
import { QUEUE_ACTIONS_TEXT } from "./text";
import { STATE_TEXT, stateLabel } from "../../components/stateText";

/** The states `clean` accepts. */
const CLEAN_STATES: readonly CleanQueueBody["state"][] = [
  "completed",
  "failed",
  "dead",
  "waiting",
  "delayed",
  "waiting-children",
];

/** The states `retry-all` accepts. */
const RETRY_ALL_STATES: readonly RetryAllBody["state"][] = [
  "failed",
  "dead",
  "completed",
];

/** Units offered for the clean age, in order. */
const UNITS: readonly DurationUnit[] = ["minutes", "hours", "days"];

/** Each unit's message. */
const UNIT_KEYS = {
  minutes: "unitMinutes",
  hours: "unitHours",
  days: "unitDays",
} as const satisfies Record<DurationUnit, string>;

/** The retry-all dialog's title per state. */
const RETRY_ALL_TITLE_KEYS = {
  failed: "retryAllTitleFailed",
  dead: "retryAllTitleDead",
  completed: "retryAllTitleCompleted",
} as const satisfies Record<RetryAllBody["state"], string>;

/** Which dialog is open. */
type OpenDialog = "drain" | "clean" | "retryAll" | null;

/** Props of {@link QueueActions}. */
export interface QueueActionsProps {
  /** The queue acted on. */
  queue: string;
  /** Whether it is paused (picks Pause or Resume); `undefined` while unknown. */
  paused: boolean | undefined;
}

/**
 * The queue-wide actions: pause/resume, drain, clean and retry-all, each
 * present only when permitted and the API is not read-only. The destructive
 * ones confirm by typing the queue name.
 */
export function QueueActions({ queue, paused }: QueueActionsProps) {
  const api = useApiClient();
  const t = useText(QUEUE_ACTIONS_TEXT);
  const canMutate = useCanMutate();
  const [open, setOpen] = useState<OpenDialog>(null);
  const close = () => setOpen(null);
  const invalidate = mutationInvalidations(queue);

  const pause = useApiMutation({
    mutationFn: () => pauseQueue(api, queue),
    successMessage: t("paused", { queue }),
    errorTitle: t("pauseError", { queue }),
    invalidate,
  });
  const resume = useApiMutation({
    mutationFn: () => resumeQueue(api, queue),
    successMessage: t("resumed", { queue }),
    errorTitle: t("resumeError", { queue }),
    invalidate,
  });

  const showPause = paused === false && canMutate("queues.pause");
  const showResume = paused === true && canMutate("queues.resume");
  const showDrain = canMutate("queues.drain");
  const showClean = canMutate("queues.clean");
  const showRetryAll = canMutate("jobs.retryAll");
  if (!showPause && !showResume && !showDrain && !showClean && !showRetryAll) {
    return null;
  }

  return (
    <div
      className="queue-actions"
      role="group"
      aria-label={t("group")}
    >
      {showPause && (
        <Button
          onClick={() => pause.mutate()}
          disabled={pause.isPending}
          aria-busy={pause.isPending || undefined}
        >
          {t("pause")}
        </Button>
      )}
      {showResume && (
        <Button
          variant="primary"
          onClick={() => resume.mutate()}
          disabled={resume.isPending}
          aria-busy={resume.isPending || undefined}
        >
          {t("resume")}
        </Button>
      )}
      {showRetryAll && (
        <Button onClick={() => setOpen("retryAll")}>{t("retryAll")}</Button>
      )}
      {showClean && (
        <Button
          variant="danger"
          onClick={() => setOpen("clean")}
        >
          {t("clean")}
        </Button>
      )}
      {showDrain && (
        <Button
          variant="danger"
          onClick={() => setOpen("drain")}
        >
          {t("drain")}
        </Button>
      )}
      {open === "drain" && (
        <DrainDialog
          queue={queue}
          onClose={close}
        />
      )}
      {open === "clean" && (
        <CleanDialog
          queue={queue}
          onClose={close}
        />
      )}
      {open === "retryAll" && (
        <RetryAllDialog
          queue={queue}
          onClose={close}
        />
      )}
    </div>
  );
}

/** Props of one action dialog. */
interface ActionDialogProps {
  /** The queue acted on. */
  queue: string;
  /** Closes the dialog. */
  onClose: () => void;
}

/** `POST /queues/:queue/drain`, with the `delayed` option. */
function DrainDialog({ queue, onClose }: ActionDialogProps) {
  const api = useApiClient();
  const t = useText(QUEUE_ACTIONS_TEXT);
  const [delayed, setDelayed] = useState(false);
  const drain = useApiMutation({
    mutationFn: (withDelayed: boolean) => drainQueue(api, queue, withDelayed),
    successMessage: (result) => t("drained", { count: result.count, queue }),
    invalidate: mutationInvalidations(queue),
    toastErrors: false,
  });
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("drainTitle", { queue })}
      description={t("drainDescription")}
      variant="danger"
      confirmLabel={t("drainConfirm")}
      pendingLabel={t("drainPending")}
      confirmText={queue}
      onConfirm={() => drain.mutateAsync(delayed)}
    >
      <Checkbox
        checked={delayed}
        onChange={setDelayed}
        label={t("drainDelayed")}
      />
    </ConfirmDialog>
  );
}

/** `POST /queues/:queue/clean`: a state, an age and a limit. */
function CleanDialog({ queue, onClose }: ActionDialogProps) {
  const api = useApiClient();
  const { limits } = useMeta();
  const toast = useToast();
  const t = useText(QUEUE_ACTIONS_TEXT);
  const ts = useText(STATE_TEXT);
  const [state, setState] = useState<CleanQueueBody["state"]>("completed");
  const [age, setAge] = useState<number | undefined>(1);
  const [unit, setUnit] = useState<DurationUnit>("days");
  const [limit, setLimit] = useState<number | undefined>(limits.defaultClean);
  const clean = useApiMutation({
    mutationFn: (body: CleanQueueBody) => cleanQueue(api, queue, body),
    onSuccess: (result) => {
      toast.success(t("cleaned", { count: result.count, queue }), {
        description:
          result.ids.length > 0
            ? t("cleanRemoved", { ids: listIds(result.ids) })
            : undefined,
      });
    },
    invalidate: mutationInvalidations(queue),
    toastErrors: false,
  });
  const olderThan = toMs(age, unit);
  const limitValid =
    limit !== undefined &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= limits.maxClean;
  const fieldError = (key: string) => clean.fieldErrors[key];
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("cleanTitle", { queue })}
      description={t("cleanDescription")}
      variant="danger"
      confirmLabel={t("cleanConfirm")}
      pendingLabel={t("cleanPending")}
      confirmText={queue}
      confirmDisabled={olderThan === undefined || !limitValid}
      onConfirm={() =>
        clean.mutateAsync({ state, olderThan: olderThan ?? 0, limit })
      }
    >
      <Field
        label={t("state")}
        error={fieldError("state")}
      >
        <Select
          alwaysSet
          options={CLEAN_STATES.map((value) => ({
            value,
            label: stateLabel(ts, value),
          }))}
          value={state}
          onChange={setState}
        />
      </Field>
      <div className="field-row">
        <Field
          label={t("olderThan")}
          error={fieldError("olderThan")}
          required
        >
          <NumberInput
            placeholder={t("olderThanPlaceholder")}
            value={age}
            onChange={setAge}
            min={0}
            step="any"
          />
        </Field>
        <Field label={t("unit")}>
          <Select
            alwaysSet
            options={UNITS.map((value) => ({
              value,
              label: t(UNIT_KEYS[value]),
            }))}
            value={unit}
            onChange={setUnit}
          />
        </Field>
      </div>
      <Field
        label={t("limit")}
        hint={t("limitHint", { max: limits.maxClean })}
        error={
          fieldError("limit") ??
          (limitValid ? undefined : t("limitRange", { max: limits.maxClean }))
        }
      >
        <NumberInput
          placeholder={t("limitPlaceholder")}
          value={limit}
          onChange={setLimit}
          min={1}
          max={limits.maxClean}
        />
      </Field>
    </ConfirmDialog>
  );
}

/** `POST /queues/:queue/jobs/retry-all`: synchronous, so the dialog stays pending until it answers. */
function RetryAllDialog({ queue, onClose }: ActionDialogProps) {
  const api = useApiClient();
  const { limits } = useMeta();
  const toast = useToast();
  const t = useText(QUEUE_ACTIONS_TEXT);
  const ts = useText(STATE_TEXT);
  const [state, setState] = useState<RetryAllBody["state"]>("failed");
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [limit, setLimit] = useState<number | undefined>(limits.maxRetryAll);
  const [resetAttempts, setResetAttempts] = useState(true);
  const retryAll = useApiMutation({
    mutationFn: (body: RetryAllBody) => retryAllJobs(api, queue, body),
    onSuccess: (result) => {
      toast.success(t("retried", { count: result.count, queue }), {
        description:
          result.ids.length === 0
            ? undefined
            : result.truncated
              ? t("retriedTruncated", {
                  ids: listIds(result.ids),
                  max: limits.maxRetryAllIds,
                })
              : listIds(result.ids),
      });
    },
    invalidate: mutationInvalidations(queue),
    toastErrors: false,
  });
  const limitValid =
    limit !== undefined &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= limits.maxRetryAll;
  const inProgress =
    isApiError(retryAll.error) &&
    retryAll.error.code === "OPERATION_IN_PROGRESS";
  const fieldError = (key: string) => retryAll.fieldErrors[key];
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t(RETRY_ALL_TITLE_KEYS[state], { queue })}
      description={t("retryAllDescription")}
      confirmLabel={t("retryAllConfirm")}
      pendingLabel={t("retryAllPending")}
      confirmText={queue}
      confirmDisabled={!limitValid}
      onConfirm={() =>
        retryAll.mutateAsync({
          state,
          name: name.trim() || undefined,
          reason: reason.trim() || undefined,
          limit,
          resetAttempts,
        })
      }
    >
      <Field
        label={t("state")}
        error={fieldError("state")}
      >
        <Select
          alwaysSet
          options={RETRY_ALL_STATES.map((value) => ({
            value,
            label: stateLabel(ts, value),
          }))}
          value={state}
          onChange={setState}
        />
      </Field>
      <Field
        label={t("jobName")}
        hint={t("jobNameHint")}
        error={fieldError("name")}
      >
        <TextInput
          placeholder={t("jobNamePlaceholder")}
          value={name}
          onChange={setName}
          maxLength={200}
        />
      </Field>
      <Field
        label={t("reason")}
        hint={t("reasonHint")}
        error={fieldError("reason")}
      >
        <TextInput
          placeholder={t("reasonPlaceholder")}
          value={reason}
          onChange={setReason}
          maxLength={500}
        />
      </Field>
      <Field
        label={t("limit")}
        hint={t("limitHint", { max: limits.maxRetryAll })}
        error={
          fieldError("limit") ??
          (limitValid
            ? undefined
            : t("limitRange", { max: limits.maxRetryAll }))
        }
      >
        <NumberInput
          placeholder={t("limitPlaceholder")}
          value={limit}
          onChange={setLimit}
          min={1}
          max={limits.maxRetryAll}
        />
      </Field>
      <Checkbox
        checked={resetAttempts}
        onChange={setResetAttempts}
        label={t("resetAttempts")}
      />
      {inProgress && (
        <p
          className="notice"
          role="note"
          data-testid="retry-all-in-progress"
        >
          {t("inProgress")}
        </p>
      )}
    </ConfirmDialog>
  );
}
