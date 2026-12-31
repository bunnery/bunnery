import type { ReactNode } from "react";
import type { JobDefaultKey } from "../../../../api/contract";
import type { JobDefaultsDto } from "../../../../api/types";
import type {
  BackoffDraft,
  Draft,
  DraftOf,
  NumberKey,
  RetentionDraft,
  RetentionKey,
  RetentionMode,
} from "./draft";
import { readError } from "@bunnery/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  JOB_DEFAULT_BACKOFF_TYPES,
  JOB_DEFAULT_KEYS,
  JOB_DEFAULTS_BOUNDS,
} from "../../../../api/contract";
import { isApiError } from "../../../../api/errors";
import {
  getJobDefaults,
  jobDefaultsKey,
  resetJobDefaults,
  setJobDefaults,
} from "../../../../api/jobDefaults";
import { mutationInvalidations } from "../../../../api/queues";
import { Badge } from "../../../../../kit/components/Badge";
import { Button } from "../../../../../kit/components/Button";
import { Dialog } from "../../../../../kit/components/Dialog";
import { Field } from "../../../../../kit/components/Field";
import { NumberInput, Select } from "../../../../../kit/components/inputs";
import { getText, useText } from "../../../../../kit/i18n";
import { ProblemBanner } from "../../../../components/ProblemBanner";
import { useApiClient } from "../../../../context";
import { useApiMutation } from "../../../../hooks/useApiMutation";
import { formatMs } from "../../duration";
import {
  describeValue,
  draftOf,
  KEY_TEXT,
  numberBounds,
  planPatch,
  USE_CODE,
} from "./draft";
import { JOB_DEFAULTS_TEXT } from "./text";
import { codeTag } from "../../../../components/tags";

/** Props of {@link JobDefaultsDialog}. */
export interface JobDefaultsDialogProps {
  /** The queue. */
  queue: string;
  /** The defaults as read when the dialog opened: the form starts from them, and a save sends their `seq` as `expectedSeq`. */
  defaults: JobDefaultsDto;
  /** Asks to close. */
  onClose: () => void;
}

/** The codes a write answers when the stored defaults moved on since they were read. */
const CONFLICT_CODES: ReadonlySet<string> = new Set([
  "CONTROL_CONTENDED",
  "DEFAULTS_CHANGED",
]);

/** What saving or resetting says: the change reaches producers within `propagationMs`. */
function propagationNote(result: JobDefaultsDto): string {
  return getText(JOB_DEFAULTS_TEXT)("propagation", {
    time: formatMs(result.propagationMs),
  });
}

/**
 * Edit a queue's job defaults: every key of `JOB_DEFAULT_KEYS`, bounded by
 * `JOB_DEFAULTS_BOUNDS`, each showing what a job gets now, what the code
 * asks for, and whether the stored override replaces it.
 *
 * A save sends a merge patch — only the changed keys, `null` for one set back
 * to the code's value — with `expectedSeq`, so it cannot silently overwrite a
 * change someone else made meanwhile: that answers 409, and the dialog asks
 * to re-read. Saving never touches jobs already pending; that is the separate
 * Apply to pending jobs… action.
 */
export function JobDefaultsDialog({
  queue,
  defaults: initial,
  onClose,
}: JobDefaultsDialogProps) {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [defaults, setDefaults] = useState(initial);
  const [draft, setDraft] = useState<Draft>({});
  const [error, setError] = useState<Error | null>(null);
  const [rereading, setRereading] = useState(false);
  const resetNoteId = useId();
  const t = useText(JOB_DEFAULTS_TEXT);

  const plan = planPatch(defaults, draft);
  const invalid = Object.keys(plan.errors).length > 0;

  const save = useApiMutation({
    mutationFn: () => setJobDefaults(api, queue, plan.body),
    invalidate: mutationInvalidations(queue),
    successMessage: (result) =>
      t("saved", { queue, propagation: propagationNote(result) }),
    toastErrors: false,
    onSuccess: onClose,
    onError: setError,
  });
  const reset = useApiMutation({
    mutationFn: () => resetJobDefaults(api, queue, defaults.seq),
    invalidate: mutationInvalidations(queue),
    successMessage: (result) =>
      t("resetDone", { queue, propagation: propagationNote(result) }),
    toastErrors: false,
    onSuccess: onClose,
    onError: setError,
  });
  const pending = save.isPending || reset.isPending || rereading;
  const conflict = isApiError(error) && CONFLICT_CODES.has(error.code);

  /** Reads the defaults again and starts the form over from them. */
  const reread = async () => {
    setRereading(true);
    try {
      const fresh = await getJobDefaults(api, queue);
      queryClient.setQueryData(jobDefaultsKey(queue), fresh);
      setDefaults(fresh);
      setDraft({});
      setError(null);
    } catch (caught) {
      setError(readError(caught));
    } finally {
      setRereading(false);
    }
  };

  /** Replaces one key's draft. */
  const edit = <K extends JobDefaultKey>(
    key: K,
    value: DraftOf<K> | typeof USE_CODE,
  ) => setDraft((current) => ({ ...current, [key]: value }));

  /** Forgets one key's edit, so it is left as it is. */
  const undo = (key: JobDefaultKey) =>
    setDraft((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });

  /** The form value shown for a key: its edit, else what a job gets now. */
  const shown = <K extends JobDefaultKey>(key: K): DraftOf<K> => {
    const edited: DraftOf<K> | typeof USE_CODE | undefined = draft[key];
    return edited !== undefined && edited !== USE_CODE
      ? edited
      : draftOf(key, defaults.effective[key]);
  };

  /** The inputs of one key, showing its form value and editing its draft. */
  const editorOf = <K extends JobDefaultKey>(key: K, error: ReactNode) => (
    <KeyEditor
      keyName={key}
      value={shown(key)}
      onChange={(value) => edit(key, value)}
      error={error}
    />
  );

  return (
    <Dialog
      open
      onClose={onClose}
      closeOnEscape={!pending}
      closeOnBackdrop={!pending}
      size="lg"
      title={t("dialogTitle", { queue })}
      description={t.rich("dialogDescription", {
        code: codeTag,
        queue,
      })}
      footer={
        <>
          <Button
            onClick={onClose}
            disabled={pending}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setError(null);
              save.mutate();
            }}
            disabled={pending || invalid || plan.changed.length === 0}
            aria-busy={save.isPending || undefined}
          >
            {save.isPending ? t("saving") : t("save")}
          </Button>
        </>
      }
    >
      {error !== null &&
        (conflict ? (
          <div
            className="job-defaults-conflict"
            role="alert"
          >
            <p>{t("conflict")}</p>
            <Button
              size="sm"
              onClick={() => void reread()}
              disabled={rereading}
              aria-busy={rereading || undefined}
            >
              {rereading ? t("rereading") : t("reread")}
            </Button>
          </div>
        ) : (
          <ProblemBanner
            error={error}
            title={t("saveFailed")}
          />
        ))}
      <p className="job-defaults-note muted">{t("codeSourceHint")}</p>
      <div className="job-defaults-form">
        {JOB_DEFAULT_KEYS.map((key) => {
          const overridden = defaults.overridden.includes(key);
          const usesCode = draft[key] === USE_CODE;
          const code = describeValue(key, defaults.code[key]);
          const serverError =
            save.fieldErrors[key] ??
            Object.entries(save.fieldErrors).find(([path]) =>
              path.startsWith(`${key}.`),
            )?.[1];
          const error = plan.errors[key] ?? serverError;
          return (
            <fieldset
              key={key}
              className="job-defaults-row"
              data-testid={`job-default-${key}`}
            >
              <legend>
                {t(KEY_TEXT[key].label)}{" "}
                {overridden && <Badge tone="accent">{t("overridden")}</Badge>}
              </legend>
              <p className="job-defaults-values muted">
                {t("nowAndCode", {
                  now: describeValue(key, defaults.effective[key]),
                  code,
                })}
              </p>
              {usesCode ? (
                <p className="job-defaults-uses-code">
                  {t("usesCode", { code })}{" "}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => undo(key)}
                    disabled={pending}
                  >
                    {t("keepStored")}
                  </Button>
                </p>
              ) : (
                editorOf(key, error)
              )}
              {overridden && !usesCode && (
                <Button
                  size="sm"
                  onClick={() => edit(key, USE_CODE)}
                  disabled={pending}
                >
                  {t("useCode")}
                </Button>
              )}
            </fieldset>
          );
        })}
      </div>
      {defaults.overridden.length > 0 && (
        <div className="job-defaults-reset">
          <Button
            variant="danger"
            onClick={() => {
              setError(null);
              reset.mutate();
            }}
            disabled={pending}
            aria-busy={reset.isPending || undefined}
            aria-describedby={resetNoteId}
          >
            {reset.isPending ? t("resetting") : t("resetToCode")}
          </Button>
          <p
            id={resetNoteId}
            className="job-defaults-reset-note"
          >
            {t("resetCannotRestore")}
          </p>
        </div>
      )}
    </Dialog>
  );
}

/** Props of {@link KeyEditor}. */
interface KeyEditorProps<K extends JobDefaultKey, V = DraftOf<K>> {
  /** The key edited. */
  keyName: K;
  /** Its form value: `V`, the key's form value, so a kind's editor (`KEY_EDITORS`) takes the props of each key of that kind. */
  value: V;
  /** Called with the new form value. */
  onChange: (value: V) => void;
  /** Why the value cannot be saved, if it cannot. */
  error: ReactNode;
}

/** The inputs of a key edited as a whole number. */
function NumberKeyEditor({
  keyName,
  value,
  onChange,
  error,
}: KeyEditorProps<NumberKey, number | undefined>) {
  const t = useText(JOB_DEFAULTS_TEXT);
  const bounds = numberBounds(keyName);
  return (
    <Field
      label={t(KEY_TEXT[keyName].label)}
      hint={t("numberHint", {
        hint: t(KEY_TEXT[keyName].hint),
        min: bounds.min,
        max: bounds.max,
      })}
      error={error}
    >
      <NumberInput
        placeholder={t("numberPlaceholder")}
        value={value}
        min={bounds.min}
        max={bounds.max}
        onChange={onChange}
      />
    </Field>
  );
}

/** The inputs of the backoff key. */
function BackoffKeyEditor({
  value,
  onChange,
  error,
}: KeyEditorProps<"backoff", BackoffDraft>) {
  return (
    <BackoffEditor
      value={value}
      onChange={onChange}
      error={error}
    />
  );
}

/** The inputs of a key edited as a retention. */
function RetentionKeyEditor({
  keyName,
  value,
  onChange,
  error,
}: KeyEditorProps<RetentionKey, RetentionDraft>) {
  const t = useText(JOB_DEFAULTS_TEXT);
  return (
    <RetentionEditor
      label={t(KEY_TEXT[keyName].label)}
      hint={t(KEY_TEXT[keyName].hint)}
      value={value}
      onChange={onChange}
      error={error}
    />
  );
}

/** The editor of each key, by its kind (`KEY_KIND`). */
const KEY_EDITORS: {
  [K in JobDefaultKey]: (props: KeyEditorProps<K>) => ReactNode;
} = {
  attempts: NumberKeyEditor,
  backoff: BackoffKeyEditor,
  timeout: NumberKeyEditor,
  priority: NumberKeyEditor,
  removeOnComplete: RetentionKeyEditor,
  removeOnFail: RetentionKeyEditor,
  keepLogs: NumberKeyEditor,
  keepStacktraces: NumberKeyEditor,
};

/** The inputs of one key, by its kind. */
function KeyEditor<K extends JobDefaultKey>(props: KeyEditorProps<K>) {
  const Editor: (props: KeyEditorProps<K>) => ReactNode =
    KEY_EDITORS[props.keyName];
  return <Editor {...props} />;
}

/** Props of {@link BackoffEditor}. */
interface BackoffEditorProps {
  /** The backoff as the form holds it. */
  value: BackoffDraft;
  /** Called with the new backoff. */
  onChange: (value: BackoffDraft) => void;
  /** Why it cannot be saved, if it cannot. */
  error: ReactNode;
}

/** Strategy, delay, longest delay and jitter. */
function BackoffEditor({ value, onChange, error }: BackoffEditorProps) {
  const delay = JOB_DEFAULTS_BOUNDS.backoffDelay;
  const max = JOB_DEFAULTS_BOUNDS.backoffMax;
  const jitter = JOB_DEFAULTS_BOUNDS.backoffJitter;
  const t = useText(JOB_DEFAULTS_TEXT);
  return (
    <div className="field-row job-defaults-backoff">
      <Field
        label={t("backoffStrategy")}
        hint={t("backoffStrategyHint")}
      >
        <Select
          alwaysSet
          options={JOB_DEFAULT_BACKOFF_TYPES.map((type) => ({ value: type }))}
          value={value.type}
          onChange={(type) => onChange({ ...value, type })}
        />
      </Field>
      <Field
        label={t("backoffDelay")}
        hint={t("range", { min: delay.min, max: delay.max })}
        error={error}
      >
        <NumberInput
          placeholder={t("backoffDelayPlaceholder")}
          value={value.delay}
          min={delay.min}
          max={delay.max}
          onChange={(next) => onChange({ ...value, delay: next })}
        />
      </Field>
      <Field
        label={t("backoffMax")}
        hint={t("backoffMaxHint", { max: max.max })}
      >
        <NumberInput
          placeholder={t("backoffMaxPlaceholder")}
          value={value.max}
          min={max.min}
          max={max.max}
          onChange={(next) => onChange({ ...value, max: next })}
        />
      </Field>
      <Field
        label={t("backoffJitterLabel")}
        hint={t("backoffJitterHint", { min: jitter.min, max: jitter.max })}
      >
        <NumberInput
          placeholder={t("backoffJitterPlaceholder")}
          value={value.jitter}
          min={jitter.min}
          max={jitter.max}
          step="any"
          onChange={(next) => onChange({ ...value, jitter: next })}
        />
      </Field>
    </div>
  );
}

/** The retention modes, in the select's order, with their labels' keys. */
const RETENTION_OPTIONS = [
  { value: "keep", label: "retentionKeep" },
  { value: "limit", label: "retentionLimit" },
  { value: "remove", label: "retentionRemove" },
] as const satisfies readonly { value: RetentionMode; label: string }[];

/** Props of {@link RetentionEditor}. */
interface RetentionEditorProps {
  /** The key's label, e.g. "Completed jobs". */
  label: string;
  /** What it is. */
  hint: string;
  /** The retention as the form holds it. */
  value: RetentionDraft;
  /** Called with the new retention. */
  onChange: (value: RetentionDraft) => void;
  /** Why it cannot be saved, if it cannot. */
  error: ReactNode;
}

/** Keep forever, remove at once, or keep a count and/or an age. */
function RetentionEditor({
  label,
  hint,
  value,
  onChange,
  error,
}: RetentionEditorProps) {
  const count = JOB_DEFAULTS_BOUNDS.retentionCount;
  const ttl = JOB_DEFAULTS_BOUNDS.retentionTtl;
  const t = useText(JOB_DEFAULTS_TEXT);
  return (
    <div className="field-row job-defaults-retention">
      <Field
        label={label}
        hint={value.mode === "remove" ? t("removeHint", { hint }) : hint}
        error={value.mode === "limit" ? undefined : error}
      >
        <Select
          alwaysSet
          options={RETENTION_OPTIONS.map((option) => ({
            value: option.value,
            label: t(option.label),
          }))}
          value={value.mode}
          onChange={(mode) => onChange({ ...value, mode })}
        />
      </Field>
      {value.mode === "limit" && (
        <>
          <Field
            label={t("mostKept", { label })}
            hint={t("mostKeptHint", { min: count.min, max: count.max })}
            error={error}
          >
            <NumberInput
              placeholder={t("mostKeptPlaceholder")}
              value={value.count}
              min={count.min}
              max={count.max}
              onChange={(next) => onChange({ ...value, count: next })}
            />
          </Field>
          <Field
            label={t("keptFor", { label })}
            hint={t("keptForHint", { max: ttl.max })}
          >
            <NumberInput
              placeholder={t("keptForPlaceholder")}
              value={value.ttl}
              min={ttl.min}
              max={ttl.max}
              onChange={(next) => onChange({ ...value, ttl: next })}
            />
          </Field>
        </>
      )}
    </div>
  );
}
