import type { RunnerInfoDto, TriggerRunnerBody } from "../../../api/types";
import type { JsonEditorState } from "../../../../kit/components/jsonParse";
import { useState } from "react";
import { triggerRunner } from "../../../api/runnerActions";
import { runnerInvalidations } from "../../../api/runners";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Field } from "../../../../kit/components/Field";
import { Checkbox } from "../../../../kit/components/inputs";
import { JsonEditor } from "../../../../kit/components/JsonEditor";
import { jsonEditorState } from "../../../../kit/components/jsonParse";
import { useToast } from "../../../../kit/components/toast";
import { useApiClient } from "../../../context";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { useText } from "../../../../kit/i18n";
import { useMeta } from "../../../meta/hooks";
import { explained } from "./explain";
import { RUNNER_TRIGGER_TEXT } from "./text";
import { toastTriggerOutcome } from "./triggerOutcome";

/** Props of one runner action dialog. */
export interface RunnerDialogProps {
  /** The runner acted on. */
  runner: RunnerInfoDto;
  /** Closes the dialog. */
  onClose: () => void;
}

/** `POST /runners/:runner/trigger`: force, and args only when the API accepts them. */
export function TriggerDialog({ runner, onClose }: RunnerDialogProps) {
  const t = useText(RUNNER_TRIGGER_TEXT);
  const api = useApiClient();
  const meta = useMeta();
  const toast = useToast();
  const maxBytes = meta.limits.maxJobDataBytes;
  const [force, setForce] = useState(false);
  const [args, setArgs] = useState<JsonEditorState>(() =>
    jsonEditorState("", { maxBytes, allowEmpty: true }),
  );
  const trigger = useApiMutation({
    mutationFn: (body: TriggerRunnerBody) =>
      triggerRunner(api, runner.id, body),
    onSuccess: (outcome) => toastTriggerOutcome(toast, runner, outcome),
    invalidate: runnerInvalidations(runner.id),
    toastErrors: false,
  });
  const argsAllowed = meta.runnerTriggerArgs;
  const argsInvalid = argsAllowed && (!args.valid || args.overLimit);

  const confirm = async () => {
    const body: TriggerRunnerBody = {
      ...(force ? { force: true } : {}),
      ...(argsAllowed && args.value !== undefined ? { args: args.value } : {}),
    };
    try {
      await trigger.mutateAsync(body);
    } catch (error) {
      throw explained(error, "trigger");
    }
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("title", { runner: runner.id })}
      description={t("description")}
      confirmLabel={t("confirm")}
      pendingLabel={t("pending")}
      confirmDisabled={argsInvalid}
      onConfirm={confirm}
    >
      <Checkbox
        checked={force}
        onChange={setForce}
        label={t("force")}
        hint={t("forceHint")}
      />
      {argsAllowed && (
        <Field
          label={t("args")}
          hint={t("argsHint")}
        >
          <JsonEditor
            placeholder={t("argsPlaceholder")}
            value={args.text}
            onChange={setArgs}
            maxBytes={maxBytes}
            allowEmpty
            rows={6}
          />
        </Field>
      )}
      {!runner.isLocal && (
        <p
          className="runner-note"
          role="note"
          data-testid="trigger-non-local-note"
        >
          {t("nonLocalNote")}
        </p>
      )}
    </ConfirmDialog>
  );
}
