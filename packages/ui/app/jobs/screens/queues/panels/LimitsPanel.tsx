import type { FieldErrors } from "../../../hooks/useApiMutation";
import type { FormEvent } from "react";
import type { QueueLimitsBody, QueueLimitsDto } from "../../../api/types";
import type { LimitsDraftRow } from "./limitsDraft";
import { useState } from "react";
import { isApiError } from "../../../api/errors";
import {
  mutationInvalidations,
  removeQueueLimits,
  setQueueLimits,
} from "../../../api/queues";
import { Button } from "../../../../kit/components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Field } from "../../../../kit/components/Field";
import { NumberInput, TextInput } from "../../../../kit/components/inputs";
import { useText } from "../../../../kit/i18n";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { useApiClient } from "../../../context";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { formatMs } from "../duration";
import { draftFromLimits, limitsBodyFromDraft } from "./limitsDraft";
import { LIMITS_TEXT } from "./text";

/** Props of {@link LimitsPanel}. */
export interface LimitsPanelProps {
  /** The queue. */
  queue: string;
  /** Its stored limits (`null` for none). */
  limits: QueueLimitsDto | null;
  /** Whether the caller may change them (`queues.limits`, not read-only). */
  editable: boolean;
}

/** The queue's limits: a read-only summary, or an editor when permitted. */
export function LimitsPanel({ queue, limits, editable }: LimitsPanelProps) {
  if (!editable) {
    return <LimitsSummary limits={limits} />;
  }
  // Remounts when the stored limits change, so the form starts from them.
  return (
    <LimitsEditor
      key={JSON.stringify(limits)}
      queue={queue}
      limits={limits}
    />
  );
}

/** The stored limits as text. */
function LimitsSummary({ limits }: { limits: QueueLimitsDto | null }) {
  const t = useText(LIMITS_TEXT);
  if (!limits || Object.keys(limits).length === 0) {
    return <p className="muted">{t("none")}</p>;
  }
  const describe = (row: {
    rate?: { max: number; duration: number };
    concurrency?: number;
  }) => {
    const rate = row.rate && {
      max: row.rate.max,
      window: formatMs(row.rate.duration),
    };
    if (rate && row.concurrency !== undefined) {
      return t("summaryBoth", { ...rate, count: row.concurrency });
    }
    if (rate) {
      return t("summaryRate", rate);
    }
    return row.concurrency === undefined
      ? t("summaryNone")
      : t("summaryConcurrency", { count: row.concurrency });
  };
  return (
    <dl className="limits-summary">
      <dt>{t("queue")}</dt>
      <dd>{describe(limits)}</dd>
      {Object.entries(limits.names ?? {}).map(([name, row]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{describe(row)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Props of {@link LimitsRowFields}. */
interface LimitsRowFieldsProps {
  /** The row. */
  row: LimitsDraftRow;
  /** Replaces the row. */
  onChange: (row: LimitsDraftRow) => void;
  /** The field-error key prefix, e.g. `""` or `"names.email."`. */
  prefix: string;
  /** Field errors from the last save. */
  errors: FieldErrors;
  /** Label prefix, e.g. "Queue" or the job name. */
  label: string;
  /**
   * What the row limits, as the hints put it: `"queue"` for the queue-wide
   * row, or the job name a per-name row applies to (`""` while it is unnamed).
   */
  scope: { kind: "queue" } | { kind: "name"; name: string };
}

/**
 * Rate max, rate window and concurrency inputs for one row, each with a hint
 * saying what it limits. The limits are the QUEUE's, enforced across every
 * worker in every process — not a worker's own settings — so the hints say
 * that, and that an empty field means no limit.
 */
function LimitsRowFields({
  row,
  onChange,
  prefix,
  errors,
  label,
  scope,
}: LimitsRowFieldsProps) {
  const t = useText(LIMITS_TEXT);
  const error = (key: string) => errors[`${prefix}${key}`];
  const which = {
    scope: scope.kind === "queue" ? "queue" : scope.name ? "named" : "unnamed",
    name: scope.kind === "name" ? scope.name : "",
  };
  return (
    <div className="field-row limits-row">
      <Field
        label={t("rateMaxLabel", { label })}
        hint={t("rateMaxHint", which)}
        error={error("rate.max") ?? error("rate")}
      >
        <NumberInput
          placeholder={t("rateMaxPlaceholder")}
          value={row.rateMax}
          onChange={(rateMax) => onChange({ ...row, rateMax })}
          min={1}
        />
      </Field>
      <Field
        label={t("rateWindowLabel", { label })}
        hint={t("rateWindowHint")}
        error={error("rate.duration")}
      >
        <TextInput
          placeholder={t("rateWindowPlaceholder")}
          value={row.rateDuration}
          onChange={(rateDuration) => onChange({ ...row, rateDuration })}
          maxLength={100}
        />
      </Field>
      <Field
        label={t("concurrencyLabel", { label })}
        hint={t("concurrencyHint", which)}
        error={error("concurrency")}
      >
        <NumberInput
          placeholder={t("concurrencyPlaceholder")}
          value={row.concurrency}
          onChange={(concurrency) => onChange({ ...row, concurrency })}
          min={1}
        />
      </Field>
    </div>
  );
}

/** The editor: `PUT` the form, or `PUT null` to remove every limit. */
function LimitsEditor({
  queue,
  limits,
}: {
  queue: string;
  limits: QueueLimitsDto | null;
}) {
  const api = useApiClient();
  const t = useText(LIMITS_TEXT);
  const [draft, setDraft] = useState(() => draftFromLimits(limits));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const save = useApiMutation({
    mutationFn: (body: QueueLimitsBody | null) =>
      body === null
        ? removeQueueLimits(api, queue)
        : setQueueLimits(api, queue, body),
    successMessage: (_result, body) =>
      body === null ? t("removed", { queue }) : t("saved", { queue }),
    invalidate: mutationInvalidations(queue),
    toastErrors: false,
  });
  const submit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    save.mutate(limitsBodyFromDraft(draft));
  };
  const contended =
    isApiError(save.error) && save.error.code === "LIMITS_CONTENDED";
  const bannerError =
    save.error &&
    (Object.keys(save.fieldErrors).length === 0 ||
      save.unplacedIssues.length > 0)
      ? save.error
      : null;
  const nextKey = draft.names.reduce(
    (max, row) => Math.max(max, row.key + 1),
    0,
  );

  return (
    <>
      <form
        className="limits-editor"
        aria-label={t("formLabel")}
        onSubmit={submit}
      >
        <LimitsRowFields
          row={draft.queue}
          onChange={(row) => setDraft({ ...draft, queue: row })}
          prefix=""
          errors={save.fieldErrors}
          label={t("queue")}
          scope={{ kind: "queue" }}
        />
        <fieldset className="limits-names">
          <legend>{t("perName")}</legend>
          {draft.names.length === 0 && (
            <p className="muted">{t("perNameNone")}</p>
          )}
          {draft.names.map((row, index) => (
            <div
              key={row.key}
              className="limits-name"
            >
              <Field
                label={t("nameLabel", { index: index + 1 })}
                hint={t("nameHint")}
              >
                <TextInput
                  placeholder={t("namePlaceholder")}
                  value={row.name}
                  onChange={(name) =>
                    setDraft({
                      ...draft,
                      names: draft.names.map((item) =>
                        item.key === row.key ? { ...item, name } : item,
                      ),
                    })
                  }
                  maxLength={200}
                />
              </Field>
              <LimitsRowFields
                row={row}
                onChange={(next) =>
                  setDraft({
                    ...draft,
                    names: draft.names.map((item) =>
                      item.key === row.key ? { ...item, ...next } : item,
                    ),
                  })
                }
                prefix={`names.${row.name.trim()}.`}
                errors={save.fieldErrors}
                label={row.name.trim() || t("nameLabel", { index: index + 1 })}
                scope={{ kind: "name", name: row.name.trim() }}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setDraft({
                    ...draft,
                    names: draft.names.filter((item) => item.key !== row.key),
                  })
                }
              >
                {row.name.trim()
                  ? t("removeNamed", { name: row.name.trim() })
                  : t("removeUnnamed", { index: index + 1 })}
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            onClick={() =>
              setDraft({
                ...draft,
                names: [
                  ...draft.names,
                  {
                    key: nextKey,
                    name: "",
                    rateMax: undefined,
                    rateDuration: "",
                    concurrency: undefined,
                  },
                ],
              })
            }
          >
            {t("addName")}
          </Button>
        </fieldset>
        {bannerError !== null && (
          <ProblemBanner
            error={bannerError}
            title={contended ? t("contended") : t("saveFailed")}
            onRetry={contended ? () => submit() : undefined}
          />
        )}
        <div className="form-actions">
          <Button
            type="submit"
            variant="primary"
            disabled={save.isPending}
            aria-busy={save.isPending || undefined}
          >
            {save.isPending ? t("saving") : t("save")}
          </Button>
          {limits !== null && (
            <Button
              variant="danger"
              onClick={() => setConfirmRemove(true)}
              disabled={save.isPending}
            >
              {t("removeAll")}
            </Button>
          )}
        </div>
      </form>
      <ConfirmDialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t("confirmTitle", { queue })}
        description={t("confirmDescription")}
        variant="danger"
        confirmLabel={t("confirmLabel")}
        onConfirm={() => save.mutateAsync(null)}
      />
    </>
  );
}
