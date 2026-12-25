import type { QueueDemandDto } from "../../../api/types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { demandKeys, demandUrls, getQueueDemand } from "../../../api/demand";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { KeyValue } from "../../../../kit/components/KeyValue";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { RelativeTime } from "../../../components/RelativeTime";
import { Spinner } from "../../../../kit/components/Spinner";
import { useFormat, useText } from "../../../../kit/i18n";
import { useApiClient } from "../../../context";
import { useRefreshInterval } from "../live";
import {
  DEMAND_FIGURES,
  demandFigureHint,
  formatDemandFigure,
  qualify,
} from "./demand";
import { DEMAND_TEXT } from "./demandFigures/text";
import { DEMAND_PANEL_TEXT } from "./text";

/** Props of {@link DemandPanel}. */
export interface DemandPanelProps {
  /** The queue. */
  queue: string;
}

/**
 * `GET /queues/:queue/demand`: the figures a scaler polls to decide how many
 * workers to run, as this API answers them now, and the URLs it would poll.
 *
 * Every figure is written as the answer qualifies it (see `./demand`): "≥"
 * when a count reached the cap, "≈" when the backend's fallback produced it.
 * A paused queue reads demand and outstanding as 0 over its unchanged
 * backlog, which a note says, so a 0 is not mistaken for an empty queue.
 */
export function DemandPanel({ queue }: DemandPanelProps) {
  const api = useApiClient();
  const refetchInterval = useRefreshInterval("demand");
  const t = useText(DEMAND_PANEL_TEXT);
  const demand = useQuery({
    queryKey: demandKeys.queue(queue),
    queryFn: ({ signal }) => getQueueDemand(api, queue, signal),
    refetchInterval,
    placeholderData: keepPreviousData,
  });
  if (demand.isPending) {
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  if (demand.isError) {
    return (
      <ProblemBanner
        error={demand.error}
        title={t("loadFailed")}
        onRetry={() => void demand.refetch()}
      />
    );
  }
  return (
    <DemandReading
      reading={demand.data}
      urls={demandUrls(api.base, queue, window.location.origin)}
    />
  );
}

/** Props of {@link DemandReading}. */
interface DemandReadingProps {
  /** The answer. */
  reading: QueueDemandDto;
  /** Where a scaler reads it. */
  urls: { json: string; prometheus: string };
}

/** One demand answer, its qualifications, and the scaler URLs. */
function DemandReading({ reading, urls }: DemandReadingProps) {
  const t = useText(DEMAND_PANEL_TEXT);
  const figures = useText(DEMAND_TEXT);
  const f = useFormat();
  const approximate = DEMAND_FIGURES.some(
    ({ figure }) => qualify(reading, figure).approximate,
  );
  return (
    <div
      className="demand-panel"
      data-testid="queue-demand"
    >
      {reading.paused && (
        <p
          className="notice"
          role="note"
          data-testid="demand-paused"
        >
          {t("paused")}
        </p>
      )}
      {reading.capped && (
        <p
          className="notice"
          role="note"
          data-testid="demand-capped"
        >
          {t("capped")}
        </p>
      )}
      {approximate && (
        <p
          className="notice"
          role="note"
          data-testid="demand-approximate"
        >
          {t("approximate")}
        </p>
      )}
      <KeyValue
        items={[
          ...DEMAND_FIGURES.map(({ figure, label, hint }) => ({
            key: figure,
            label: figures(label),
            value: (
              <span
                className="num"
                title={demandFigureHint(reading, figure)}
                data-testid={`demand-${figure}`}
              >
                {formatDemandFigure(reading, figure)}
              </span>
            ),
            hint: figures(hint),
          })),
          {
            key: "workers",
            label: t("workersLabel"),
            value: (
              <span
                className="num"
                data-testid="demand-workers"
              >
                {f.number(reading.workers, { maximumFractionDigits: 0 })}
              </span>
            ),
            hint: t("workersHint"),
          },
          {
            key: "nextDueAt",
            label: t("nextDueLabel"),
            value: (
              <span data-testid="demand-next-due">
                {reading.nextDueAt === null ? (
                  t("noneScheduled")
                ) : (
                  <RelativeTime
                    value={reading.nextDueAt}
                    hint={reading.exact ? undefined : t("nextDueApproximate")}
                  />
                )}
              </span>
            ),
            hint: t("nextDueHint"),
          },
          {
            key: "at",
            label: t("readLabel"),
            value: <RelativeTime value={reading.at} />,
          },
        ]}
      />
      <div className="demand-urls">
        <p className="muted">{t("urlsNote")}</p>
        <DemandUrl
          label="JSON"
          url={urls.json}
          testId="demand-url-json"
        />
        <DemandUrl
          label={t("prometheus")}
          url={urls.prometheus}
          testId="demand-url-prometheus"
        />
      </div>
    </div>
  );
}

/** One scaler URL with a copy button. */
function DemandUrl({
  label,
  url,
  testId,
}: {
  /** What format it serves. */
  label: string;
  /** The absolute URL. */
  url: string;
  /** Its test id. */
  testId: string;
}) {
  const t = useText(DEMAND_PANEL_TEXT);
  return (
    <div className="demand-url">
      <span className="demand-url-label">{label}</span>
      <code data-testid={testId}>{url}</code>
      <CopyButton
        text={url}
        ariaLabel={t("copyUrl", { format: label })}
      />
    </div>
  );
}
