import type { WorkerStopPersistence } from "../../../api/contract";
import type { WorkerDto } from "../../../api/types";
import { useState } from "react";
import { WORKER_STOP_PERSISTENCE } from "../../../api/contract";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Field } from "../../../../kit/components/Field";
import { Select } from "../../../../kit/components/inputs";
import { useText } from "../../../../kit/i18n";
import { PERSISTENCE_KEYS, WORKER_ACTIONS_TEXT } from "./text";

/** Props of {@link StopWorkerDialog}. */
export interface StopWorkerDialogProps {
  /** Whether it is showing. */
  open: boolean;
  /** Asks to close. */
  onClose: () => void;
  /** The worker to stop, as the last read returned it. */
  worker: WorkerDto;
  /** Stops it; `persist` is sent only when the deployment lets it be chosen. */
  onConfirm: (persist?: WorkerStopPersistence) => Promise<object>;
}

/**
 * Stop one worker: it finishes the jobs it holds and parks its loop, staying
 * in the registry so Start can bring it back.
 *
 * How long the stop survives is the deployment's setting
 * (`control.stopPersistence`). When it allows a per-stop choice
 * (`stopPersistenceOverridable`) this offers both, preselecting the
 * configured one; otherwise it states what will happen.
 */
export function StopWorkerDialog({
  open,
  onClose,
  worker,
  onConfirm,
}: StopWorkerDialogProps) {
  const t = useText(WORKER_ACTIONS_TEXT);
  const configured = worker.control?.stopPersistence ?? "process";
  const choosable = worker.control?.stopPersistenceOverridable === true;
  const [persist, setPersist] = useState<WorkerStopPersistence>(configured);
  const active = worker.active;
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={t("stopTitle", { id: worker.id })}
      description={
        active > 0
          ? t("stopDescriptionActive", { count: active })
          : t("stopDescriptionIdle")
      }
      confirmLabel={t("stopConfirm")}
      pendingLabel={t("stopping")}
      variant="danger"
      onConfirm={() => onConfirm(choosable ? persist : undefined)}
    >
      {choosable ? (
        <Field
          label={t("persistence")}
          hint={t(PERSISTENCE_KEYS[persist].hint)}
        >
          <Select
            alwaysSet
            value={persist}
            onChange={setPersist}
            options={WORKER_STOP_PERSISTENCE.map((value) => ({
              value,
              label: t(PERSISTENCE_KEYS[value].label),
            }))}
          />
        </Field>
      ) : (
        <p className="muted">{t(PERSISTENCE_KEYS[configured].hint)}</p>
      )}
    </ConfirmDialog>
  );
}
