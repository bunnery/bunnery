import type { LogsWindow } from "../../api/jobs";
import type { JobState, SortOrder } from "../../api/types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { getJobLogs, jobKeys } from "../../api/jobs";
import { Card } from "../../../kit/components/Card";
import { Select } from "../../../kit/components/inputs";
import { Pager } from "../../../kit/components/Pager";
import { ProblemBanner } from "../../components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { useMeta } from "../../meta/hooks";
import { LogLines } from "../logs/LogLines";
import { ClearLogsButton } from "./ClearLogsButton";
import {
  defaultLogLimit,
  LOG_PAGE_SIZES,
  LOG_POLL_MS,
  logsFollow,
  logsRefetchInterval,
} from "./polling";
import { JOB_LOGS_TEXT } from "./text";

/** The order choices, each with the key of its label in {@link JOB_LOGS_TEXT}. */
const ORDER_OPTIONS = [
  { value: "asc", label: "orderAsc" },
  { value: "desc", label: "orderDesc" },
] as const satisfies readonly {
  value: SortOrder;
  label: keyof typeof JOB_LOGS_TEXT.messages;
}[];

/** Props of {@link JobLogs}. */
export interface JobLogsProps {
  /** The job's queue. */
  queue: string;
  /** The job's id. */
  id: string;
  /** The job's state: the page refreshes while it is active or waiting. */
  state: JobState;
}

/**
 * A job's log lines: paged (at most `limits.maxLogPage` a page), oldest or
 * newest first, refreshing every few seconds while the job can still log.
 * "Clear logs…" sits beside the order when `jobs.clearLogs` is granted.
 */
export function JobLogs({ queue, id, state }: JobLogsProps) {
  const t = useText(JOB_LOGS_TEXT);
  const orderOptions = useMemo(
    () =>
      ORDER_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.label),
      })),
    [t],
  );
  const api = useApiClient();
  const { limits } = useMeta();
  const orderId = useId();
  const [view, setView] = useState<LogsWindow>(() => ({
    offset: 0,
    limit: defaultLogLimit(limits.maxLogPage),
    order: "asc",
  }));
  const logs = useQuery({
    queryKey: jobKeys.logs(queue, id, view),
    queryFn: ({ signal }) => getJobLogs(api, queue, id, view, signal),
    placeholderData: keepPreviousData,
    refetchInterval: logsRefetchInterval(state),
  });
  const data = logs.data;
  const total = data?.page.total ?? 0;
  /** A line's 1-based number in the whole log, whichever the order. */
  const lineNumber = (index: number) =>
    view.order === "asc"
      ? view.offset + index + 1
      : total - view.offset - index;

  return (
    <Card
      title={t("title")}
      actions={
        <span className="job-logs-controls">
          <span className="job-logs-order">
            <label htmlFor={orderId}>{t("order")}</label>
            <Select
              alwaysSet
              id={orderId}
              options={orderOptions}
              value={view.order}
              onChange={(order) =>
                setView((current) => ({ ...current, order, offset: 0 }))
              }
            />
          </span>
          <ClearLogsButton
            queue={queue}
            id={id}
            state={state}
            total={data ? total : null}
            onCleared={() => setView((current) => ({ ...current, offset: 0 }))}
          />
        </span>
      }
    >
      {logsFollow(state) && (
        <p
          className="muted job-logs-follow"
          data-testid="logs-follow"
        >
          {t("follow", { seconds: LOG_POLL_MS / 1000, state })}
        </p>
      )}
      {!data ? (
        logs.isError ? (
          <ProblemBanner
            error={logs.error}
            title={t("loadFailed")}
            onRetry={() => void logs.refetch()}
          />
        ) : (
          <Spinner
            label={t("loading")}
            showLabel
          />
        )
      ) : (
        <>
          {logs.isError && (
            <ProblemBanner
              error={logs.error}
              title={t("refreshFailed")}
              onRetry={() => void logs.refetch()}
            />
          )}
          {data.items.length === 0 ? (
            <p className="muted">{total === 0 ? t("empty") : t("emptyPage")}</p>
          ) : (
            <LogLines
              label={t("lines")}
              items={data.items.map((line, index) => ({
                // Lines are positional; the number is their identity.
                id: lineNumber(index),
                number: lineNumber(index),
                text: line,
              }))}
            />
          )}
          <Pager
            label={t("pages")}
            offset={view.offset}
            limit={view.limit}
            total={total}
            itemCount={data.items.length}
            hasMore={data.page.hasMore}
            pageSizes={LOG_PAGE_SIZES}
            maxPageSize={limits.maxLogPage}
            onChange={(next) => setView((current) => ({ ...current, ...next }))}
          />
          <p className="muted job-logs-total">{t("total", { count: total })}</p>
        </>
      )}
    </Card>
  );
}
