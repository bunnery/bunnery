import type { ReactNode } from "react";
import type { JobDto } from "../../api/types";
import { useState } from "react";
import {
  FAIL_REASON_MAX_LENGTH,
  failJob,
  mutationInvalidation,
} from "../../api/jobs";
import { DialogPresence } from "../../../kit/components/Dialog";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../../kit/components/Field";
import { TextInput } from "../../../kit/components/inputs";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useApiMutation } from "../../hooks/useApiMutation";
import { FAIL_CONFIRM_TAIL_LENGTH, failConfirmation } from "./failConfirm";
import { withFriendlyErrors } from "./jobErrors";
import { FAIL_JOB_TEXT } from "./text";

/** An id or an event's name in a sentence, as code. */
function code(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link FailJobDialog}. */
export interface FailJobDialogProps {
  /** The job to fail. */
  job: JobDto;
  /** Whether the dialog is open. The reason resets on each opening. */
  open: boolean;
  /** Called to close it: cancel, Escape, or after a successful fail. */
  onClose: () => void;
}

/** Fails a job for good (`POST /queues/:queue/jobs/:id/fail`), with a required reason. */
export function FailJobDialog(props: FailJobDialogProps) {
  return (
    <DialogPresence open={props.open}>
      <OpenFailJobDialog {...props} />
    </DialogPresence>
  );
}

/** The mounted dialog; its state lives exactly as long as one opening. */
function OpenFailJobDialog({ job, onClose }: FailJobDialogProps) {
  const t = useText(FAIL_JOB_TEXT);
  const api = useApiClient();
  const [reason, setReason] = useState("");
  const fail = useApiMutation({
    mutationFn: async (text: string) => {
      const run = () => failJob(api, job.queue, job.id, text);
      return await withFriendlyErrors("fail", run);
    },
    successMessage: t("failed"),
    invalidate: mutationInvalidation(job.queue),
    // The confirm dialog shows the failure in place.
    toastErrors: false,
  });
  // The API stores the reason exactly as sent, so it is sent as typed: it
  // needs a character other than whitespace (the schema's `\S`) and at
  // most FAIL_REASON_MAX_LENGTH characters, spaces counted.
  const blank = !/\S/.test(reason);
  const tooLong = reason.length > FAIL_REASON_MAX_LENGTH;
  const confirmation = failConfirmation(job.id);
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      variant="danger"
      title={t("title")}
      description={t.rich("description", { id: job.id, code })}
      confirmLabel={t("confirm")}
      pendingLabel={t("pending")}
      confirmText={confirmation.text}
      confirmTextLabel={
        confirmation.whole
          ? undefined
          : t.rich("typeTail", {
              count: FAIL_CONFIRM_TAIL_LENGTH,
              text: confirmation.text,
              code,
            })
      }
      confirmDisabled={blank || tooLong}
      onConfirm={() => fail.mutateAsync(reason)}
    >
      {job.state === "active" && (
        <p
          className="job-note job-note-warning"
          data-testid="fail-active-note"
        >
          {t("activeNote")}
        </p>
      )}
      <Field
        label={t("reason")}
        required
        hint={t("reasonHint", { max: FAIL_REASON_MAX_LENGTH })}
        error={
          fail.fieldErrors.reason ??
          (tooLong
            ? t("reasonTooLong", { max: FAIL_REASON_MAX_LENGTH })
            : reason !== "" && blank
              ? t("reasonBlank")
              : undefined)
        }
      >
        <TextInput
          placeholder={t("reasonPlaceholder")}
          value={reason}
          onChange={setReason}
          disabled={fail.isPending}
        />
      </Field>
    </ConfirmDialog>
  );
}
