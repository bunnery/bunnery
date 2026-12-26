import type { RunRecordDto } from "../../api/types";
import { Badge } from "../../../kit/components/Badge";
import { CopyButton } from "../../../kit/components/CopyButton";
import { JsonView } from "../../../kit/components/JsonView";
import { KeyValue } from "../../../kit/components/KeyValue";
import { RelativeTime } from "../../components/RelativeTime";
import { useFormat, useText } from "../../../kit/i18n";
import { ErrorDetails } from "../job/ErrorDetails";
import { RUN_SOURCE, RUN_STATUS, runDuration } from "./runnerFormat";
import { RUN_RECORD_TEXT } from "./text";

/** Props of {@link RunStatusBadge}. */
export interface RunStatusBadgeProps {
  /** The run's status. */
  status: RunRecordDto["status"];
}

/** A run's outcome, colour-coded. */
export function RunStatusBadge({ status }: RunStatusBadgeProps) {
  const t = useText(RUN_RECORD_TEXT);
  const { label, tone } = RUN_STATUS[status];
  return <Badge tone={tone}>{t(label)}</Badge>;
}

/** Props of {@link RunRecordDetails}. */
export interface RunRecordDetailsProps {
  /** The run. */
  run: RunRecordDto;
}

/** Everything a run recorded: ids, timings, the process's exit, the error and the result. */
export function RunRecordDetails({ run }: RunRecordDetailsProps) {
  const t = useText(RUN_RECORD_TEXT);
  const f = useFormat();
  const where =
    run.pid === undefined
      ? (run.host ?? null)
      : run.host
        ? t("whereHostPid", { host: run.host, pid: String(run.pid) })
        : t("wherePid", { pid: String(run.pid) });
  return (
    <div
      className="run-record"
      data-testid={`run-${run.runId}`}
    >
      <KeyValue
        className="run-summary"
        items={[
          {
            label: t("runId"),
            value: (
              <span className="run-id-line">
                <code>{run.runId}</code>
                <CopyButton
                  text={run.runId}
                  ariaLabel={t("copyRunId", { runId: run.runId })}
                />
              </span>
            ),
          },
          {
            label: t("status"),
            value: <RunStatusBadge status={run.status} />,
          },
          { label: t("attempt"), value: f.number(run.attempt) },
          { label: t("source"), value: t(RUN_SOURCE[run.source]) },
          {
            label: t("execution"),
            value: run.mode === "remote" ? t("executionRemote") : run.mode,
          },
          where !== null && { label: t("where"), value: where },
          {
            label: t("started"),
            value: <RelativeTime value={run.startedAt} />,
          },
          {
            label: t("finished"),
            value:
              run.finishedAt === undefined ? null : (
                <RelativeTime value={run.finishedAt} />
              ),
          },
          { label: t("duration"), value: runDuration(run) },
          run.exitCode !== undefined && {
            label: t("exitCode"),
            value: run.exitCode === null ? null : String(run.exitCode),
          },
          run.signal !== undefined && {
            label: t("signal"),
            value: run.signal,
          },
          run.detached !== undefined && {
            label: t("detached"),
            value: run.detached ? t("detachedYes") : t("detachedNo"),
          },
        ]}
      />
      {run.error && (
        <ErrorDetails
          error={run.error}
          label={t("errorLabel", { runId: run.runId })}
        />
      )}
      {run.result !== undefined && (
        <JsonView
          value={run.result}
          label={t("resultLabel", { runId: run.runId })}
          expandDepth={1}
        />
      )}
    </div>
  );
}
