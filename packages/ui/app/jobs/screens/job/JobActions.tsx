import type { ReactNode } from "react";
import type { JobDto } from "../../api/types";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  jobKeys,
  mutationInvalidation,
  promoteJob,
  queueScreenPath,
  removeJob,
  retryJob,
} from "../../api/jobs";
import { Button } from "../../../kit/components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Checkbox } from "../../../kit/components/inputs";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useNavigate } from "../../routing";
import { FailJobDialog } from "./FailJobDialog";
import { withFriendlyErrors } from "./jobErrors";
import { useJobActionGates } from "./jobGates";
import { JOB_ACTIONS_TEXT } from "./text";
import { UpdateJobDialog } from "./UpdateJobDialog";

/** The job's id in a sentence, as code. */
function code(children: ReactNode) {
  return <code>{children}</code>;
}

/** The dialog currently open, if any. */
type OpenDialog = "retry" | "remove" | "update" | "fail" | null;

/** The job's action buttons and their dialogs. Renders nothing when no action is allowed. */
export function JobActions({ job }: { job: JobDto }) {
  const t = useText(JOB_ACTIONS_TEXT);
  const api = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const gates = useJobActionGates(job);
  const [open, setOpen] = useState<OpenDialog>(null);
  const [resetAttempts, setResetAttempts] = useState(true);
  const invalidate = mutationInvalidation(job.queue);

  const retry = useApiMutation({
    mutationFn: async (reset: boolean) => {
      const run = () => retryJob(api, job.queue, job.id, reset);
      return await withFriendlyErrors("retry", run);
    },
    successMessage: t("retried"),
    invalidate,
    // The confirm dialog shows the failure in place.
    toastErrors: false,
  });
  const promote = useApiMutation({
    mutationFn: () =>
      withFriendlyErrors("promote", () => promoteJob(api, job.queue, job.id)),
    successMessage: t("promoted"),
    errorTitle: t("promoteFailed"),
    invalidate,
  });
  const remove = useApiMutation({
    mutationFn: () =>
      withFriendlyErrors("remove", () => removeJob(api, job.queue, job.id)),
    successMessage: t("removed"),
    invalidate,
    toastErrors: false,
    onSuccess: async () => {
      // Drop the job's cache first, so the invalidation after this does not
      // re-read a job that no longer exists.
      await queryClient.cancelQueries({
        queryKey: jobKeys.job(job.queue, job.id),
      });
      queryClient.removeQueries({ queryKey: jobKeys.job(job.queue, job.id) });
      navigate(queueScreenPath(job.queue));
    },
  });

  if (
    !gates.retry &&
    !gates.promote &&
    !gates.remove &&
    !gates.update &&
    !gates.fail
  ) {
    return null;
  }
  return (
    <div
      className="job-actions"
      role="group"
      aria-label={t("group")}
    >
      {gates.retry && (
        <Button
          onClick={() => {
            setResetAttempts(true);
            setOpen("retry");
          }}
        >
          {t("retry")}
        </Button>
      )}
      {gates.promote && (
        <Button
          disabled={promote.isPending}
          aria-busy={promote.isPending || undefined}
          onClick={() => promote.mutate()}
        >
          {promote.isPending ? t("promoting") : t("promote")}
        </Button>
      )}
      {gates.update && (
        <Button onClick={() => setOpen("update")}>{t("edit")}</Button>
      )}
      {gates.fail && (
        <Button
          variant="danger"
          onClick={() => setOpen("fail")}
        >
          {t("fail")}
        </Button>
      )}
      {gates.remove && (
        <Button
          variant="danger"
          onClick={() => setOpen("remove")}
        >
          {t("remove")}
        </Button>
      )}

      <ConfirmDialog
        open={open === "retry"}
        onClose={() => setOpen(null)}
        title={t("retryTitle")}
        description={t("retryDescription")}
        confirmLabel={t("retry")}
        pendingLabel={t("retrying")}
        onConfirm={() => retry.mutateAsync(resetAttempts)}
      >
        <Checkbox
          checked={resetAttempts}
          onChange={setResetAttempts}
          label={t("resetAttempts")}
          hint={t("resetAttemptsHint")}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={open === "remove"}
        onClose={() => setOpen(null)}
        variant="danger"
        title={t("removeTitle")}
        description={t.rich("removeDescription", { id: job.id, code })}
        confirmLabel={t("remove")}
        pendingLabel={t("removing")}
        onConfirm={() => remove.mutateAsync()}
      />

      <FailJobDialog
        job={job}
        open={open === "fail"}
        onClose={() => setOpen(null)}
      />

      <UpdateJobDialog
        job={job}
        open={open === "update"}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}
