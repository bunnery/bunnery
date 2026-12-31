import type { JobDefaultsApplyState } from "../../../../api/contract";
import type {
  ApplyJobDefaultsBody,
  JobDefaultsDto,
} from "../../../../api/types";
import type { ApplyOutcome, ApplyTotals } from "./applyLoop";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { JOB_DEFAULTS_APPLY_STATES } from "../../../../api/contract";
import { isApiError } from "../../../../api/errors";
import {
  applyBatchLimit,
  applyJobDefaults,
  getJobDefaults,
  jobDefaultsKey,
} from "../../../../api/jobDefaults";
import { mutationInvalidations } from "../../../../api/queues";
import { Button } from "../../../../../kit/components/Button";
import { Dialog } from "../../../../../kit/components/Dialog";
import { Checkbox } from "../../../../../kit/components/inputs";
import { KeyValue } from "../../../../../kit/components/KeyValue";
import { useFormat, useText } from "../../../../../kit/i18n";
import { ProblemBanner } from "../../../../components/ProblemBanner";
import { useApiClient } from "../../../../context";
import { useMeta } from "../../../../meta/hooks";
import { emptyTotals, runApplyLoop } from "./applyLoop";
import { describeValue, KEY_TEXT } from "./draft";
import { APPLY_DEFAULTS_TEXT, JOB_DEFAULTS_TEXT } from "./text";
import { codeTag } from "../../../../components/tags";
import { STATE_TEXT, stateLabel } from "../../../../components/stateText";
import { readError } from "@bunnery/contract";

/** Props of {@link ApplyDefaultsDialog}. */
export interface ApplyDefaultsDialogProps {
  /** The queue. */
  queue: string;
  /** The defaults as read when the dialog opened: their `seq` is what every call applies, and their `pending` counts what the states offer. */
  defaults: JobDefaultsDto;
  /** Asks to close. */
  onClose: () => void;
}

/** Where the dialog is: choosing, walking, or showing how a walk ended. */
type Phase =
  | {
      /** Choosing states and options. */
      kind: "confirm";
      /** The last dry run's outcome, when one ran, to show beside the choices. */
      preview?: Finished;
    }
  | {
      /** Calls in flight, batch after batch. */
      kind: "running";
      /** Whether this walk writes nothing. */
      dryRun: boolean;
      /** Totals so far. */
      totals: ApplyTotals;
      /** Cancel was pressed: the walk stops after the batch in flight. */
      stopping: boolean;
    }
  | Finished
  | {
      /** The stored defaults moved on (409 `DEFAULTS_CHANGED`): nothing more was applied. */
      kind: "conflict";
      /** Whether the walk was a dry run. */
      dryRun: boolean;
      /** What had been done before the refusal. */
      totals: ApplyTotals;
    };

/** A walk that ended: done, cancelled, or failed. */
interface Finished {
  /** A walk that ended. */
  kind: "finished";
  /** Whether it wrote nothing. */
  dryRun: boolean;
  /** How it ended. */
  outcome: ApplyOutcome;
}

/** Whether any walked job will have `attempts` lowered: the stored value is below the code's. */
function lowersAttempts(defaults: JobDefaultsDto): boolean {
  return (
    defaults.overridden.includes("attempts") &&
    defaults.effective.attempts < defaults.code.attempts
  );
}

/**
 * Apply a queue's stored job defaults to the jobs already pending: an
 * explicit, separate action, never a side effect of saving.
 *
 * The user picks the states (`JOB_DEFAULTS_APPLY_STATES`, all ticked) and
 * whether jobs added before the explicit record are included (unticked), may
 * run a dry run first to see what WOULD change, and confirms. The walk then
 * calls the API batch by batch (`cursor` → `next`) until `done`, pinned to the
 * `seq` read when the dialog opened, showing progress, with Cancel between
 * batches. A 409 `DEFAULTS_CHANGED` stops it and asks to re-read.
 */
export function ApplyDefaultsDialog({
  queue,
  defaults: initial,
  onClose,
}: ApplyDefaultsDialogProps) {
  const api = useApiClient();
  const meta = useMeta();
  const queryClient = useQueryClient();
  const t = useText(APPLY_DEFAULTS_TEXT);
  const keyText = useText(JOB_DEFAULTS_TEXT);
  const ts = useText(STATE_TEXT);
  const [defaults, setDefaults] = useState(initial);
  const [states, setStates] = useState<readonly JobDefaultsApplyState[]>(
    JOB_DEFAULTS_APPLY_STATES,
  );
  const [includeUnmarked, setIncludeUnmarked] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "confirm" });
  const [rereading, setRereading] = useState(false);
  const [rereadError, setRereadError] = useState<Error | null>(null);
  const stopRef = useRef(false);
  // A dialog unmounted mid-walk (the screen navigated away) stops the walk
  // after the batch in flight, rather than rewriting on unseen.
  useEffect(
    () => () => {
      stopRef.current = true;
    },
    [],
  );

  const running = phase.kind === "running";
  const selected = JOB_DEFAULTS_APPLY_STATES.filter((state) =>
    states.includes(state),
  );
  const upperBound = selected.reduce(
    (sum, state) => sum + defaults.pending[state],
    0,
  );
  const preview = phase.kind === "confirm" ? phase.preview : undefined;
  const warnExhausted =
    lowersAttempts(defaults) ||
    (preview !== undefined && preview.outcome.totals.exhausted > 0);

  /**
   * Runs one walk (a dry run or the real thing), updating the phase as batches
   * answer; `resume` continues a stopped or failed walk from its cursor.
   */
  const walk = async (
    dryRun: boolean,
    resume?: { cursor: string | undefined; totals: ApplyTotals },
  ) => {
    stopRef.current = false;
    const start = resume?.totals ?? emptyTotals();
    setPhase({ kind: "running", dryRun, totals: start, stopping: false });
    const outcome = await runApplyLoop({
      cursor: resume?.cursor,
      totals: start,
      request: (cursor) => {
        const body: ApplyJobDefaultsBody = {
          seq: defaults.seq,
          states: [...selected],
          limit: applyBatchLimit(meta.limits.maxApplyDefaults),
          dryRun,
          includeUnmarked,
        };
        if (cursor !== undefined) {
          body.cursor = cursor;
        }
        return applyJobDefaults(api, queue, body);
      },
      onBatch: (totals) =>
        setPhase((current) =>
          current.kind === "running" ? { ...current, totals } : current,
        ),
      shouldStop: () => stopRef.current,
    });
    if (!dryRun && outcome.totals.batches > 0) {
      // The jobs changed: re-read the counts, the table and the defaults.
      for (const queryKey of mutationInvalidations(queue)) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }
    if (
      outcome.status === "failed" &&
      isApiError(outcome.error) &&
      outcome.error.code === "DEFAULTS_CHANGED"
    ) {
      setPhase({ kind: "conflict", dryRun, totals: outcome.totals });
      return;
    }
    const finished: Finished = { kind: "finished", dryRun, outcome };
    setPhase(
      dryRun && outcome.status === "done"
        ? { kind: "confirm", preview: finished }
        : finished,
    );
  };

  /** Reads the defaults again and goes back to the choices. */
  const reread = async () => {
    setRereading(true);
    setRereadError(null);
    try {
      const fresh = await getJobDefaults(api, queue);
      queryClient.setQueryData(jobDefaultsKey(queue), fresh);
      setDefaults(fresh);
      setPhase({ kind: "confirm" });
    } catch (caught) {
      setRereadError(readError(caught));
    } finally {
      setRereading(false);
    }
  };

  const toggle = (state: JobDefaultsApplyState, on: boolean) =>
    setStates((current) =>
      on ? [...current, state] : current.filter((item) => item !== state),
    );

  const nothingOverridden = defaults.overridden.length === 0;
  const applyLabel = t("apply", { count: upperBound });
  const yes = (on: boolean) => (on ? "yes" : "no");

  return (
    <Dialog
      open
      onClose={onClose}
      closeOnEscape={!running}
      closeOnBackdrop={!running}
      showCloseButton={!running}
      size="lg"
      role="alertdialog"
      title={t("title", { queue })}
      description={t("irreversible")}
      footer={
        phase.kind === "confirm" ? (
          <>
            <Button onClick={onClose}>{t("cancel")}</Button>
            <Button
              onClick={() => void walk(true)}
              disabled={selected.length === 0 || nothingOverridden}
            >
              {preview ? t("previewAgain") : t("preview")}
            </Button>
            <Button
              variant="danger"
              onClick={() => void walk(false)}
              disabled={selected.length === 0 || nothingOverridden}
            >
              {applyLabel}
            </Button>
          </>
        ) : phase.kind === "running" ? (
          <Button
            onClick={() => {
              stopRef.current = true;
              setPhase({ ...phase, stopping: true });
            }}
            disabled={phase.stopping}
          >
            {phase.stopping ? t("stopping") : t("cancel")}
          </Button>
        ) : (
          <>
            {phase.kind === "finished" && phase.outcome.status !== "done" && (
              <Button
                onClick={() => {
                  const { outcome } = phase;
                  if (outcome.status !== "done") {
                    void walk(phase.dryRun, {
                      cursor: outcome.cursor,
                      totals: outcome.totals,
                    });
                  }
                }}
              >
                {t("resume")}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={onClose}
            >
              {t("close")}
            </Button>
          </>
        )
      }
    >
      {phase.kind === "confirm" && (
        <>
          <p>
            {t.rich("writes", {
              code: codeTag,
            })}
          </p>
          <ul
            className="job-defaults-apply-keys"
            aria-label={t("valuesWritten")}
          >
            {defaults.overridden.map((key) => (
              <li key={key}>
                {t("valueWritten", {
                  label: keyText(KEY_TEXT[key].label),
                  value: describeValue(key, defaults.effective[key]),
                })}
              </li>
            ))}
          </ul>
          {nothingOverridden && <p role="alert">{t("nothingOverridden")}</p>}
          <fieldset className="job-defaults-apply-states">
            <legend>{t("states")}</legend>
            {JOB_DEFAULTS_APPLY_STATES.map((state) => (
              <Checkbox
                key={state}
                label={t("state", {
                  state: stateLabel(ts, state),
                  count: Math.round(defaults.pending[state]),
                })}
                checked={states.includes(state)}
                onChange={(on) => toggle(state, on)}
              />
            ))}
            {selected.length === 0 && (
              <p className="field-error">{t("tickOne")}</p>
            )}
          </fieldset>
          <Checkbox
            label={t("includeUnmarked")}
            hint={t("includeUnmarkedHint")}
            checked={includeUnmarked}
            onChange={setIncludeUnmarked}
          />
          <p className="muted">{t("upperBound", { count: upperBound })}</p>
          {defaults.overridden.includes("priority") && (
            <p className="muted">{t("priorityNote")}</p>
          )}
          {warnExhausted && (
            <p
              className="job-defaults-warning"
              data-testid="exhausted-warning"
            >
              {t("exhaustedWarning")}
              {preview !== undefined &&
                preview.outcome.totals.exhausted > 0 && (
                  <>
                    {" "}
                    {t("previewFound", {
                      count: preview.outcome.totals.exhausted,
                    })}
                  </>
                )}
            </p>
          )}
          {preview && (
            <section
              aria-label={t("previewLabel")}
              className="job-defaults-preview"
            >
              <h3>{t("previewHeading")}</h3>
              <ApplyResult
                totals={preview.outcome.totals}
                dryRun
              />
            </section>
          )}
        </>
      )}
      {phase.kind === "running" && (
        <div
          role="status"
          aria-live="polite"
          data-testid="apply-progress"
        >
          <p>
            {t("progress", {
              dryRun: yes(phase.dryRun),
              examined: Math.round(phase.totals.examined),
              upperBound: Math.round(upperBound),
              rewritten: Math.round(phase.totals.rewritten),
              batches: phase.totals.batches,
            })}
          </p>
          <progress
            max={Math.max(upperBound, phase.totals.examined, 1)}
            value={phase.totals.examined}
            aria-label={t("jobsExamined")}
          />
        </div>
      )}
      {phase.kind === "finished" && (
        <FinishedView
          dryRun={phase.dryRun}
          outcome={phase.outcome}
        />
      )}
      {phase.kind === "conflict" && (
        <div role="alert">
          <p>
            {t("conflict", {
              dryRun: yes(phase.dryRun),
              showRewritten: yes(!phase.dryRun && phase.totals.rewritten > 0),
              rewritten: phase.totals.rewritten,
            })}
          </p>
          {rereadError !== null && <ProblemBanner error={rereadError} />}
          <Button
            onClick={() => void reread()}
            disabled={rereading}
            aria-busy={rereading || undefined}
          >
            {rereading ? t("rereading") : t("reread")}
          </Button>
        </div>
      )}
    </Dialog>
  );
}

/** How a walk ended, and what it did. */
function FinishedView({
  dryRun,
  outcome,
}: {
  /** Whether it wrote nothing. */
  dryRun: boolean;
  /** How it ended. */
  outcome: ApplyOutcome;
}) {
  const t = useText(APPLY_DEFAULTS_TEXT);
  const batches = outcome.totals.batches;
  return (
    <div data-testid="apply-result">
      {outcome.status === "done" && (
        <p role="status">{t("done", { dryRun: dryRun ? "yes" : "no" })}</p>
      )}
      {outcome.status === "cancelled" && (
        <p role="status">{t("cancelled", { batches })}</p>
      )}
      {outcome.status === "failed" && (
        <ProblemBanner
          error={outcome.error}
          title={t("failed", { batches })}
        />
      )}
      <ApplyResult
        totals={outcome.totals}
        dryRun={dryRun}
      />
    </div>
  );
}

/** The counts of a walk: the five that add up to examined, and exhausted within rewritten. */
function ApplyResult({
  totals,
  dryRun,
}: {
  /** What the walk did. */
  totals: ApplyTotals;
  /** Whether it wrote nothing ("would be rewritten"). */
  dryRun: boolean;
}) {
  const t = useText(APPLY_DEFAULTS_TEXT);
  const f = useFormat();
  const count = (value: number) =>
    f.number(value, { maximumFractionDigits: 0 });
  return (
    <>
      <KeyValue
        className="job-defaults-result"
        items={[
          { label: t("examined"), value: count(totals.examined) },
          {
            label: dryRun ? t("wouldRewrite") : t("rewritten"),
            value: count(totals.rewritten),
          },
          { label: t("unchanged"), value: count(totals.unchanged) },
          {
            label: t("skippedExplicit"),
            value: count(totals.skippedExplicit),
            hint: t("skippedExplicitHint"),
          },
          {
            label: t("skippedUnmarked"),
            value: count(totals.skippedUnmarked),
          },
          {
            label: t("moved"),
            value: count(totals.moved),
            hint: t("movedHint"),
          },
          {
            label: t("exhausted"),
            value: count(totals.exhausted),
            hint: t("exhaustedHint"),
          },
        ]}
      />
      {totals.exhausted > 0 && (
        <p className="job-defaults-warning">
          {t("exhaustedResult", {
            count: totals.exhausted,
            dryRun: dryRun ? "yes" : "no",
          })}
        </p>
      )}
    </>
  );
}
