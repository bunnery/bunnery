import type { KillRunnerBody } from "../../../api/types";
import type { RunnerDialogProps } from "./TriggerDialog";
import { useState } from "react";
import {
  clearRunnerHistory,
  killRunner,
  resetRunnerStats,
  resumeRunner,
} from "../../../api/runnerActions";
import { runnerInvalidations } from "../../../api/runners";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Field } from "../../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../../kit/components/inputs";
import { useToast } from "../../../../kit/components/toast";
import { useApiClient } from "../../../context";
import { useText } from "../../../../kit/i18n";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { clearHistoryMessage, explained } from "./explain";
import { clearHistoryMayDropLiveRuns } from "./gating";
import { RUNNER_ACTIONS_TEXT } from "./text";

/** The longest kill reason the API accepts (`KillBodySchema`). */
const MAX_KILL_REASON = 200;

/** `POST /runners/:runner/resume`, optionally asking for a run at once. */
export function ResumeDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_ACTIONS_TEXT);
  const api = useApiClient();
  const [triggerNow, setTriggerNow] = useState(false);
  const resume = useApiMutation({
    mutationFn: (now: boolean) => resumeRunner(api, runner.id, now),
    successMessage: (_result, now) =>
      t("resumed", {
        runner: runner.id,
        now: now ? "yes" : "no",
        remote: runner.isLocal ? "no" : "yes",
      }),
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("resumeTitle", { runner: runner.id })}
      description={t("resumeDescription")}
      confirmLabel={t("resumeConfirm")}
      pendingLabel={t("resumePending")}
      onConfirm={async () => {
        try {
          await resume.mutateAsync(triggerNow);
        } catch (error) {
          throw explained(error, "resume");
        }
      }}
    >
      <Checkbox
        checked={triggerNow}
        onChange={setTriggerNow}
        label={t("resumeTriggerNow")}
      />
    </ConfirmDialog>
  );
}

/**
 * `POST /runners/:runner/kill`: one active run or all of them, typed
 * confirmation by the runner id. With `wait` the API answers only once the
 * runs settled, which can take the runner's closeTimeout plus killTimeout,
 * so the dialog says it is waiting.
 */
export function KillDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_ACTIONS_TEXT);
  const api = useApiClient();
  const toast = useToast();
  const activeRuns = runner.local?.activeRuns ?? [];
  const [runId, setRunId] = useState("");
  const [force, setForce] = useState(false);
  const [reason, setReason] = useState("");
  const [wait, setWait] = useState(false);
  const kill = useApiMutation({
    mutationFn: (body: KillRunnerBody) => killRunner(api, runner.id, body),
    onSuccess: (result, body) => {
      const count = result.runIds.length;
      if (count === 0) {
        toast.info(t("killNone", { runner: runner.id }));
        return;
      }
      toast.success(
        t(body.wait ? "killed" : "killRequested", {
          count,
          runner: runner.id,
        }),
        { description: result.runIds.join(", ") },
      );
    },
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });
  const trimmed = reason.trim();
  const waiting = kill.isPending && kill.variables?.wait === true;
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("killTitle", { runner: runner.id })}
      description={t("killDescription")}
      variant="danger"
      confirmLabel={t("killConfirm")}
      pendingLabel={wait ? t("killWaitingPending") : t("killPending")}
      confirmText={runner.id}
      confirmDisabled={trimmed.length > MAX_KILL_REASON}
      onConfirm={async () => {
        try {
          await kill.mutateAsync({
            ...(runId ? { runId } : {}),
            ...(force ? { force: true } : {}),
            ...(trimmed ? { reason: trimmed } : {}),
            ...(wait ? { wait: true } : {}),
          });
        } catch (error) {
          throw explained(error, "kill");
        }
      }}
    >
      <Field label={t("killRun")}>
        <Select
          placeholder={t("killRunPlaceholder")}
          options={[
            {
              value: "",
              label: t("killEvery", { count: String(activeRuns.length) }),
            },
            ...activeRuns.map((run) => ({
              value: run.runId,
              label: t("killRunOption", {
                runId: run.runId,
                source: run.source,
                attempt: String(run.attempt),
              }),
            })),
          ]}
          value={runId}
          onChange={setRunId}
          disabled={kill.isPending}
        />
      </Field>
      <Checkbox
        checked={force}
        onChange={setForce}
        label={t("killForce")}
        hint={t("killForceHint")}
        disabled={kill.isPending}
      />
      <Field
        label={t("killReason")}
        hint={t("killReasonHint", { max: String(MAX_KILL_REASON) })}
        error={
          kill.fieldErrors.reason ??
          (trimmed.length > MAX_KILL_REASON
            ? t("killReasonTooLong", { max: String(MAX_KILL_REASON) })
            : undefined)
        }
      >
        <TextInput
          placeholder={t("killReasonPlaceholder")}
          value={reason}
          onChange={setReason}
          disabled={kill.isPending}
        />
      </Field>
      <Checkbox
        checked={wait}
        onChange={setWait}
        label={t("killWait")}
        hint={t("killWaitHint")}
        disabled={kill.isPending}
      />
      {waiting && (
        <p
          className="runner-note runner-note-pending"
          role="status"
          data-testid="kill-waiting"
        >
          {t("killWaiting")}
        </p>
      )}
    </ConfirmDialog>
  );
}

/** `POST /runners/:runner/stats/reset` (204): the lifetime counters back to zero. */
export function ResetStatsDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_ACTIONS_TEXT);
  const api = useApiClient();
  const reset = useApiMutation({
    mutationFn: () => resetRunnerStats(api, runner.id),
    successMessage: () => t("resetDone", { runner: runner.id }),
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("resetTitle", { runner: runner.id })}
      description={t("resetDescription")}
      variant="danger"
      confirmLabel={t("resetConfirm")}
      pendingLabel={t("resetPending")}
      onConfirm={async () => {
        try {
          await reset.mutateAsync();
        } catch (error) {
          throw explained(error, "resetStats");
        }
      }}
    />
  );
}

/**
 * `DELETE /runners/:runner/history`: finished runs and their logs go, runs in
 * progress stay whole, the counters and charts are untouched. Offered for a
 * runner registered in another process too; the small print about long
 * parallel runs shows only where it can apply.
 */
export function ClearHistoryDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_ACTIONS_TEXT);
  const api = useApiClient();
  const toast = useToast();
  const clear = useApiMutation({
    mutationFn: () => clearRunnerHistory(api, runner.id),
    onSuccess: (result) => {
      toast.success(
        clearHistoryMessage(result.removed, result.kept),
        result.kept.length > 0
          ? { description: t("clearKept", { runs: result.kept.join(", ") }) }
          : undefined,
      );
    },
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("clearTitle", { runner: runner.id })}
      description={t("clearDescription")}
      variant="danger"
      confirmLabel={t("clearConfirm")}
      pendingLabel={t("clearPending")}
      onConfirm={async () => {
        try {
          await clear.mutateAsync();
        } catch (error) {
          throw explained(error, "clearHistory");
        }
      }}
    >
      <p className="runner-note muted">{t("clearStaleNote")}</p>
      {clearHistoryMayDropLiveRuns(runner) && (
        <p
          className="runner-note muted"
          data-testid="clear-history-parallel-note"
        >
          {t("clearParallelNote")}
        </p>
      )}
    </ConfirmDialog>
  );
}
