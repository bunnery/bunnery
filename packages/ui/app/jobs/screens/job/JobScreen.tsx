import type { JsonValue } from "@bunnery/contract";
import type { ReactNode, SyntheticEvent } from "react";
import type { ApiError } from "../../api/errors";
import type { JobDto, JobWorkerDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { isApiError } from "../../api/errors";
import {
  DEFAULT_JOB_INCLUDE,
  getJob,
  jobKeys,
  queueScreenPath,
} from "../../api/jobs";
import { workerPath } from "../../api/workers";
import { Card } from "../../../kit/components/Card";
import { CopyButton } from "../../../kit/components/CopyButton";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { EmptyState } from "../../../kit/components/EmptyState";
import { ErrorView } from "../../components/ErrorView";
import { JsonView } from "../../../kit/components/JsonView";
import { KeyValue } from "../../../kit/components/KeyValue";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../components/ProblemBanner";
import { RelativeTime } from "../../components/RelativeTime";
import { Spinner } from "../../../kit/components/Spinner";
import { StateBadge } from "../../components/StateBadge";
import { useFormat, useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { displayText } from "../../format";
import { useCan, useFeature, usePermissionsSettled } from "../../meta/hooks";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { useWorkerPagesRouted } from "../workers/routed";
import { ErrorDetails } from "./ErrorDetails";
import { JobActions } from "./JobActions";
import { JobFlow } from "./JobFlow";
import { JobLogs } from "./JobLogs";
import { useJobLive, useJobRefetchInterval } from "./polling";
import { JOB_TEXT } from "./text";

/** An id or a queue's name in a sentence, as code. */
function code(children: ReactNode) {
  return <code>{children}</code>;
}

/** Whether an error means the job (or its queue) does not exist. */
function isNotFound(error: unknown): error is ApiError {
  return (
    isApiError(error) &&
    (error.code === "JOB_NOT_FOUND" || error.code === "QUEUE_NOT_FOUND")
  );
}

/**
 * Whether an error means the caller may not read this job (401/403): the
 * host's `authorize` can decide per job, so the scoped permissions can say
 * yes while the request itself says no.
 */
function isDenied(error: unknown): error is ApiError {
  return isApiError(error) && error.isAuth;
}

/** How a count is written: rounded to a whole number, as the API's counters are. */
const WHOLE: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

/** How a progress number is written: up to two decimals. */
const PROGRESS_DIGITS: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };

/**
 * The bar's fill for a progress number: a percentage clamped to 0–100, since
 * a processor may report anything (and `NaN` fills nothing).
 */
function progressPercent(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

/**
 * The job's progress, as `updateProgress()` reports it: a number is a
 * percentage, shown as a bar with its value; a record is a JSON tree. A store
 * may hold anything, so any other value is shown as text.
 */
export function ProgressValue({
  progress,
}: {
  /** `JobDto["progress"]`, or any other JSON an older API passes through. */
  progress: JsonValue | undefined;
}) {
  const t = useText(JOB_TEXT);
  const f = useFormat();
  if (progress === null || progress === undefined) {
    return null;
  }
  if (typeof progress === "number") {
    const percent = progressPercent(progress);
    const text = t("progressValue", {
      value: f.number(progress, PROGRESS_DIGITS),
    });
    return (
      <span
        className="job-progress"
        data-testid="job-progress"
      >
        <span
          className="job-progress-bar"
          role="progressbar"
          aria-label={t("progress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={text}
        >
          <span
            className="job-progress-fill"
            style={{ width: `${percent}%` }}
          />
        </span>
        <span className="job-progress-value">{text}</span>
      </span>
    );
  }
  if (typeof progress === "object") {
    return (
      <JsonView
        value={progress}
        label={t("progress")}
        expandDepth={1}
        copyable={false}
      />
    );
  }
  return <span>{String(progress)}</span>;
}

/** Props of {@link ProcessedBy}. */
interface ProcessedByProps {
  /** The job's queue: a worker page is addressed by it and the key. */
  queue: string;
  /** The worker that ran the job's last attempt. */
  worker: JobWorkerDto;
}

/**
 * Who ran a job's last attempt: the stable key (linked to its worker page
 * when the Workers pages are routed), the incarnation id, and host and pid
 * when the API exposes them.
 */
function ProcessedBy({ queue, worker }: ProcessedByProps) {
  const t = useText(JOB_TEXT);
  const routed = useWorkerPagesRouted();
  const where =
    worker.pid === undefined
      ? (worker.host ?? null)
      : worker.host === undefined
        ? t("pid", { pid: worker.pid })
        : t("hostPid", { host: worker.host, pid: worker.pid });
  return (
    <span
      className="job-processed-by"
      data-testid="job-processed-by"
    >
      {worker.key !== undefined &&
        (routed ? (
          <Link
            to={workerPath(queue, worker.key)}
            data-testid="job-processed-by-key"
          >
            {worker.key}
          </Link>
        ) : (
          <span data-testid="job-processed-by-key">{worker.key}</span>
        ))}
      <span className="muted">
        {t.rich(worker.key !== undefined ? "incarnation" : "worker", {
          id: worker.id,
          code,
        })}
      </span>
      {where !== null && <span className="muted">{where}</span>}
    </span>
  );
}

/** The job's state, attempts and timings. */
export function JobSummary({ job }: { job: JobDto }) {
  const t = useText(JOB_TEXT);
  const f = useFormat();
  const attribution = useFeature("jobAttribution");
  return (
    <KeyValue
      className="job-summary"
      items={[
        { label: t("state"), value: <StateBadge state={job.state} /> },
        { label: t("priority"), value: f.number(job.priority, WHOLE) },
        {
          label: t("attempts"),
          value: t("attemptsValue", {
            made: Math.round(job.attemptsMade),
            max: Math.round(job.maxAttempts),
          }),
        },
        { label: t("stalled"), value: f.number(job.stalledCount, WHOLE) },
        { label: t("runAt"), value: <RelativeTime value={job.runAt} /> },
        { label: t("created"), value: <RelativeTime value={job.createdAt} /> },
        {
          label: t("processed"),
          value: <RelativeTime value={job.processedOn} />,
        },
        {
          label: t("finished"),
          value: <RelativeTime value={job.finishedOn} />,
        },
        { label: t("expires"), value: <RelativeTime value={job.expiresAt} /> },
        {
          label: t("lockExpires"),
          value: <RelativeTime value={job.lockExpiresAt} />,
        },
        // The holder, only while the attempt runs: not who ran a finished job.
        job.state === "active" && {
          label: t("heldBy"),
          value: job.workerId ? <code>{job.workerId}</code> : null,
        },
        attribution && {
          label: t("processedBy"),
          key: "processedBy",
          value: job.processedBy ? (
            <ProcessedBy
              queue={job.queue}
              worker={job.processedBy}
            />
          ) : (
            <span data-testid="job-processed-by-none">{t("noWorker")}</span>
          ),
          hint: job.processedBy
            ? t("processedByHint")
            : t("processedByNoneHint"),
        },
        {
          label: t("repeatKey"),
          value: job.repeatKey ? <code>{job.repeatKey}</code> : null,
        },
        {
          label: t("progress"),
          value: <ProgressValue progress={job.progress} />,
          key: "progress",
        },
      ]}
    />
  );
}

/** The failure history (`include=stacktrace`), fetched the first time its section opens. */
export function JobStacktraces({ queue, id }: { queue: string; id: string }) {
  const t = useText(JOB_TEXT);
  const api = useApiClient();
  const [opened, setOpened] = useState(false);
  const traces = useQuery({
    queryKey: jobKeys.stacktrace(queue, id),
    queryFn: ({ signal }) => getJob(api, queue, id, ["stacktrace"], signal),
    enabled: opened,
  });
  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    if (event.currentTarget.open) {
      setOpened(true);
    }
  };
  const items = traces.data?.stacktrace ?? [];
  return (
    <details
      className="job-details"
      onToggle={onToggle}
      data-testid="job-stacktraces"
    >
      <summary>{t("history")}</summary>
      {!opened ? null : traces.isPending ? (
        <Spinner
          label={t("historyLoading")}
          showLabel
        />
      ) : traces.isError ? (
        <ProblemBanner
          error={traces.error}
          title={t("historyFailed")}
          onRetry={() => void traces.refetch()}
        />
      ) : items.length === 0 ? (
        <p className="muted">{t("historyEmpty")}</p>
      ) : (
        <ol className="job-stacktraces">
          {items.map((trace, index) => (
            <li
              // Newest first; a trace has no identity beyond its position.
              // eslint-disable-next-line react/no-array-index-key
              key={index}
            >
              <ErrorDetails
                error={trace}
                label={
                  index === 0
                    ? t("newestFailure")
                    : t("failureN", { n: index + 1 })
                }
              />
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/** Shown when the job, or its queue, does not exist. */
export function JobNotFound({ queue, id }: { queue: string; id: string }) {
  const t = useText(JOB_TEXT);
  return (
    <div
      className="screen"
      data-testid="job-not-found"
    >
      <EmptyState
        headingLevel={1}
        title={t("notFoundTitle")}
        description={t.rich("notFoundDescription", { id, queue, code })}
        action={
          <Link to={queueScreenPath(queue)}>{t("backTo", { queue })}</Link>
        }
      />
    </div>
  );
}

/** Props of {@link JobHidden}. */
export interface JobHiddenProps {
  /** The queue the job is in; the panel links back to it. */
  queue: string;
  /** The API's own explanation (a 401/403 problem's `detail`), shown instead of the default sentence. */
  detail?: string;
}

/** Shown when the caller may not read this queue's jobs (`jobs.read`), or the API refused this one. */
export function JobHidden({ queue, detail }: JobHiddenProps) {
  const t = useText(JOB_TEXT);
  return (
    <div
      className="screen"
      data-testid="job-hidden"
    >
      <EmptyState
        headingLevel={1}
        title={t("hiddenTitle")}
        description={detail ?? t.rich("hiddenDescription", { queue, code })}
        action={
          <Link to={queueScreenPath(queue)}>{t("backTo", { queue })}</Link>
        }
      />
    </div>
  );
}

/** Props of {@link JobDetail}. */
interface JobDetailProps {
  /** The loaded job. */
  job: JobDto;
  /** The crumbs above the title: the queues, then the job's queue. */
  breadcrumb: readonly ReactNode[];
  /** A refresh failure, under the header. */
  banner: ReactNode;
}

/** The loaded job: header, actions, the summary at the side and every section. */
function JobDetail({ job, breadcrumb, banner }: JobDetailProps) {
  const t = useText(JOB_TEXT);
  const canLogs = useCan("jobs.logs");
  const logsFeature = useFeature("logs");
  const showReturn =
    job.returnValue !== undefined &&
    (job.state === "completed" || job.returnValue !== null);
  return (
    <>
      <PageHeader
        breadcrumb={breadcrumb}
        // Defence in depth: `getJob`'s shape guard already refuses a job
        // whose name is not a string, so the "(invalid)" fallback is
        // unreachable here. In practice only the unguarded list cells show it.
        title={<span className="job-name">{displayText(job.name)}</span>}
        badges={<StateBadge state={job.state} />}
        description={
          <span className="job-id-line">
            <span className="muted">{t("id")}</span>
            <code
              className="job-id"
              data-testid="job-id"
            >
              {job.id}
            </code>
            <CopyButton
              text={job.id}
              ariaLabel={t("copyId")}
              size="sm"
            />
          </span>
        }
        actions={<JobActions job={job} />}
      />
      {banner}
      <DetailLayout
        side={
          <Card title={t("summary")}>
            <JobSummary job={job} />
          </Card>
        }
      >
        {job.failedReason && (
          <Card title={t("failure")}>
            <ErrorDetails
              error={job.failedReason}
              label={t("failure")}
            />
            <JobStacktraces
              queue={job.queue}
              id={job.id}
            />
          </Card>
        )}

        <Card title={t("data")}>
          {job.data === undefined ? (
            <p className="muted">{t("dataMissing")}</p>
          ) : (
            <JsonView
              value={job.data}
              label={t("dataLabel")}
            />
          )}
        </Card>

        {showReturn && (
          <Card title={t("returnValue")}>
            <JsonView
              value={job.returnValue}
              label={t("returnValue")}
            />
          </Card>
        )}

        {job.flow && <JobFlow job={job} />}

        {logsFeature && canLogs && (
          <JobLogs
            queue={job.queue}
            id={job.id}
            state={job.state}
          />
        )}

        {job.opts && (
          <Card title={t("options")}>
            <JsonView
              value={job.opts}
              label={t("optionsLabel")}
              expandDepth={1}
            />
          </Card>
        )}
      </DetailLayout>
    </>
  );
}

/**
 * `/queues/:queue/jobs/:id`: one job, polled until it finishes. Needs
 * `jobs.read` for the queue, as the queue's own map answers it: the job is
 * not fetched until that map has loaded, and never without `jobs.read` (or
 * after a 401/403), so a host that refuses one queue's jobs is never asked
 * for one.
 */
export function JobScreen() {
  const t = useText(JOB_TEXT);
  const { queue = "", id = "" } = useParams<{ queue: string; id: string }>();
  const api = useApiClient();
  // Scoped to the queue by the route's <QueuePermissionScope>. The job waits
  // for that map (`settled`), so an untargeted grant cannot send a read the
  // queue's own answer refuses; a later `false` also stops the polling.
  const canRead = useCan("jobs.read");
  const settled = usePermissionsSettled();
  const refetchInterval = useJobRefetchInterval();
  const job = useQuery({
    queryKey: jobKeys.job(queue, id),
    queryFn: ({ signal }) =>
      getJob(api, queue, id, DEFAULT_JOB_INCLUDE, signal),
    enabled: canRead && settled,
    refetchInterval: (query) =>
      isNotFound(query.state.error) || isDenied(query.state.error)
        ? false
        : refetchInterval(query.state.data?.state),
  });
  // Subscribes once the queue's map allows the read, and stops when the job
  // turns out to be refused or gone.
  useJobLive(
    queue,
    id,
    canRead && settled && !isDenied(job.error) && !isNotFound(job.error),
  );

  if (settled && !canRead) {
    return <JobHidden queue={queue} />;
  }
  if (isDenied(job.error)) {
    return (
      <JobHidden
        queue={queue}
        detail={job.error.detail}
      />
    );
  }
  if (isNotFound(job.error)) {
    return (
      <JobNotFound
        queue={queue}
        id={id}
      />
    );
  }
  const breadcrumb = [
    <Link
      key="queues"
      to="/queues"
    >
      {t("queues")}
    </Link>,
    <Link
      key="queue"
      to={queueScreenPath(queue)}
    >
      {queue}
    </Link>,
  ];
  return (
    <div
      className="screen job-screen"
      data-testid="job-screen"
    >
      {job.data ? null : (
        <nav
          aria-label={t("breadcrumb")}
          className="page-header-breadcrumb"
        >
          {breadcrumb.map((crumb, index) => (
            // The crumbs are a fixed path, so their place is their identity.
            // eslint-disable-next-line react/no-array-index-key
            <Fragment key={index}>
              {crumb}
              <span aria-hidden="true"> / </span>
            </Fragment>
          ))}
        </nav>
      )}
      {job.data ? (
        <JobDetail
          job={job.data}
          breadcrumb={breadcrumb}
          banner={
            job.isError && (
              <ProblemBanner
                error={job.error}
                title={t("refreshFailed")}
                onRetry={() => void job.refetch()}
              />
            )
          }
        />
      ) : job.isError ? (
        <ErrorView
          error={job.error}
          headingLevel={1}
          title={t("loadFailed")}
          onRetry={() => void job.refetch()}
        />
      ) : (
        <Spinner
          label={t("loading")}
          showLabel
        />
      )}
    </div>
  );
}
