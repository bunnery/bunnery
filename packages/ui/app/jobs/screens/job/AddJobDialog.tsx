import type { FormEvent, ReactNode } from "react";
import type { AddJobBody, AddJobResultDto } from "../../api/types";
import type { AddJobField, AddJobForm } from "./addJobForm";
import { useId, useState } from "react";
import { isApiError } from "../../api/errors";
import { addJob, jobScreenPath, mutationInvalidation } from "../../api/jobs";
import { Button } from "../../../kit/components/Button";
import { Dialog, DialogPresence } from "../../../kit/components/Dialog";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ProblemBanner } from "../../components/ProblemBanner";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useFieldProblems } from "../../hooks/useFieldProblems";
import { useMeta } from "../../meta/hooks";
import { useNavigate } from "../../routing";
import { addBody, emptyAddForm, validateAddForm } from "./addJobForm";
import { explainJobError } from "./jobErrors";
import { JobDataField, JobNameField, JobOptionsFields } from "./JobFormFields";
import { ADD_JOB_TEXT, JOB_FORM_TEXT } from "./text";

/** The queue's name in the title, as code. */
function code(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link AddJobDialog}. This interface is the contract between the two screens: keep it. */
export interface AddJobDialogProps {
  /** The queue the job is added to. */
  queue: string;
  /** Whether the dialog is open. */
  open: boolean;
  /** Called to close it: cancel, Escape, or after a successful add. */
  onClose: () => void;
}

/** Adds a job to a queue (`POST /queues/:queue/jobs`). */
export function AddJobDialog(props: AddJobDialogProps) {
  return (
    <DialogPresence open={props.open}>
      <OpenAddJobDialog {...props} />
    </DialogPresence>
  );
}

/** The mounted dialog; its state lives exactly as long as one opening. */
function OpenAddJobDialog({ queue, onClose }: AddJobDialogProps) {
  const t = useText(ADD_JOB_TEXT);
  const field = useText(JOB_FORM_TEXT);
  const api = useApiClient();
  const meta = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const formId = useId();
  const maxBytes = meta.limits.maxJobDataBytes;
  const addableNames = meta.addableNames;
  const nothingAddable = addableNames !== null && addableNames.length === 0;
  const [form, setForm] = useState<AddJobForm>(() =>
    emptyAddForm({ addableNames, maxBytes }),
  );
  const [submitted, setSubmitted] = useState(false);
  const times = useFieldProblems<"opts.runAt">();

  const add = useApiMutation({
    mutationFn: (body: AddJobBody) => addJob(api, queue, body),
    invalidate: mutationInvalidation(queue),
    toastErrors: false,
    onSuccess: (result: AddJobResultDto) => {
      const view = {
        label: t("view"),
        onClick: () => navigate(jobScreenPath(queue, result.job.id)),
      };
      if (result.added) {
        toast.success(t("added", { queue }), {
          description: t("addedId", { id: result.job.id }),
          action: view,
        });
      } else {
        toast.info(t("exists"), {
          description: t("existsDescription", { id: result.job.id }),
          action: view,
        });
      }
      onClose();
    },
  });

  const clientErrors = submitted ? validateAddForm(form) : {};
  const serverErrors = add.fieldErrors;
  const apiError = isApiError(add.error) ? add.error : null;
  // NAME_NOT_ADDABLE belongs to the name, SERIALIZATION to the data.
  const inlineCode =
    apiError?.code === "NAME_NOT_ADDABLE" || apiError?.code === "SERIALIZATION"
      ? apiError.code
      : null;
  const fieldError = (key: AddJobField): string | undefined =>
    (key === "opts.runAt" ? times.problems["opts.runAt"] : undefined) ??
    clientErrors[key] ??
    serverErrors[key] ??
    (key === "name" && inlineCode === "NAME_NOT_ADDABLE" && apiError
      ? (explainJobError(apiError, "add") ?? apiError.detail)
      : undefined) ??
    (key === "data" && inlineCode === "SERIALIZATION" && apiError
      ? (explainJobError(apiError, "add") ?? apiError.detail)
      : undefined);
  const bannerError =
    add.error &&
    !inlineCode &&
    (Object.keys(serverErrors).length === 0 || add.unplacedIssues.length > 0)
      ? add.error
      : null;
  const bodyError = serverErrors.body ?? serverErrors.opts;

  const patch = (next: Partial<AddJobForm>) =>
    setForm((current) => ({ ...current, ...next }));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (
      nothingAddable ||
      times.blocked ||
      Object.keys(validateAddForm(form)).length > 0
    ) {
      return;
    }
    add.mutate(addBody(form));
  };

  const close = () => {
    if (!add.isPending) {
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={close}
      title={t.rich("title", { queue, code })}
      size="lg"
      closeOnEscape={!add.isPending}
      closeOnBackdrop={!add.isPending}
      footer={
        <>
          <Button
            onClick={close}
            disabled={add.isPending}
          >
            {field("cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={add.isPending || nothingAddable || times.blocked}
            aria-busy={add.isPending || undefined}
          >
            {add.isPending ? field("adding") : t("submit")}
          </Button>
        </>
      }
    >
      {nothingAddable ? (
        <EmptyState
          title={t("nothingTitle")}
          description={field("nothingDescription")}
        />
      ) : (
        <form
          id={formId}
          className="job-form"
          onSubmit={onSubmit}
          noValidate
        >
          <JobNameField
            value={form.name}
            onChange={(name) => patch({ name })}
            error={fieldError("name")}
            addableNames={addableNames}
          />
          <JobDataField
            value={form.data.text}
            onChange={(data) => patch({ data })}
            error={fieldError("data")}
            maxBytes={maxBytes}
          />
          <JobOptionsFields
            form={form}
            patch={patch}
            fieldError={fieldError}
            onRunAtProblem={(problem) => times.report("opts.runAt", problem)}
          />
          {bodyError && (
            <p
              className="field-error job-form-error"
              role="alert"
            >
              {bodyError}
            </p>
          )}
          {bannerError && <ProblemBanner error={bannerError} />}
        </form>
      )}
    </Dialog>
  );
}
