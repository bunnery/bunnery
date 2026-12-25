import type { RunnerInfoDto, TriggerOutcomeDto } from "../../../api/types";
import type { ReactNode } from "react";
import type { ToastApi } from "../../../../kit/components/toast";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { getText } from "../../../../kit/i18n";
import { skipReasonText } from "./explain";
import { RUNNER_TRIGGER_TEXT } from "./text";

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/**
 * Toasts a trigger's outcome: started (with the run id to copy), queued
 * (with its position, and for a runner registered in another process who
 * starts it), or skipped (with the reason in words).
 */
export function toastTriggerOutcome(
  toast: ToastApi,
  runner: RunnerInfoDto,
  outcome: TriggerOutcomeDto,
): void {
  const t = getText(RUNNER_TRIGGER_TEXT);
  switch (outcome.outcome) {
    case "started":
      toast.success(t("started", { runner: runner.id }), {
        description: (
          <span className="run-id">
            <span>
              {t.rich("startedRun", {
                runId: outcome.runId,
                code: codeTag,
              })}
            </span>
            <CopyButton
              text={outcome.runId}
              ariaLabel={t("copyRunId")}
            />
          </span>
        ),
      });
      return;
    case "queued":
      toast.success(t("queued", { runner: runner.id }), {
        description: t(runner.isLocal ? "queuedLocal" : "queuedRemote", {
          position: String(outcome.position),
        }),
      });
      return;
    case "skipped":
      toast.info(t("skipped", { runner: runner.id }), {
        description: skipReasonText(outcome.reason),
      });
  }
}
