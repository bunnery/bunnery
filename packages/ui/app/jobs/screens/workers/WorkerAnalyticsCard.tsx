import { useQuery } from "@tanstack/react-query";
import { AnalyticsError } from "../../analytics/AnalyticsError";
import { RangeCaption } from "../../analytics/RangeCaption";
import { RangePicker } from "../../analytics/RangePicker";
import { useAnalyticsRange } from "../../analytics/useAnalyticsRange";
import { useRange } from "../../analytics/useRange";
import {
  analyticsKeys,
  describeAxis,
  getWorkerAnalytics,
} from "../../api/analytics";
import { Card } from "../../../kit/components/Card";
import { Sparkline } from "../../components/Sparkline";
import { Spinner } from "../../../kit/components/Spinner";
import { useApiClient } from "../../context";
import { useFormat, useText } from "../../../kit/i18n";
import { usePollInterval } from "../../live";
import { POLL_INTERVAL_MS } from "../../queryClient";
import { useAnalyticsGate } from "../overview/gate";
import { WORKER_CARDS_TEXT } from "./text";

/** The mean in flight's format: always one decimal. */
const MEAN_FORMAT: Intl.NumberFormatOptions = {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
};

/** Props of {@link WorkerAnalyticsCard}. */
export interface WorkerAnalyticsCardProps {
  /** The queue the key's workers consume. */
  queue: string;
  /** The stable key the series is recorded under — never an incarnation id. */
  workerKey: string;
}

/**
 * One worker key's throughput and busyness over a chosen range
 * (`GET /queues/:queue/analytics/workers/:key`), keyed by the stable key so a
 * redeploy does not end the series.
 *
 * Throughput and busyness come back with **their own** ranges: busyness is
 * sampled from heartbeats and served coarser. Each is captioned from its own
 * response's `range`, never from what was asked for. Rendered only where the
 * Overview's Workers section would be (`metrics.read`,
 * `features.workerMetrics`, `meta.analytics`, recording workers).
 */
export function WorkerAnalyticsCard({
  queue,
  workerKey,
}: WorkerAnalyticsCardProps) {
  const t = useText(WORKER_CARDS_TEXT);
  const f = useFormat();
  const api = useApiClient();
  const enabled = useAnalyticsGate("workers");
  const [range, setRange] = useRange("range");
  const { analytics, key, request } = useAnalyticsRange(range);
  const refetchInterval = usePollInterval(POLL_INTERVAL_MS);
  const series = useQuery({
    queryKey: analyticsKeys.worker(queue, workerKey, key),
    queryFn: ({ signal }) =>
      getWorkerAnalytics(api, queue, workerKey, request(), signal),
    enabled,
    refetchInterval,
  });

  if (!enabled) {
    return null;
  }
  return (
    <Card
      title={t("analyticsTitle")}
      className="analytics-section"
      actions={
        <RangePicker
          range={range}
          onChange={setRange}
          label={t("analyticsRange")}
          maxSpan={analytics?.maxSpanMs}
        />
      }
    >
      <div
        className="worker-analytics"
        data-testid="worker-analytics"
      >
        {series.isPending ? (
          <Spinner
            label={t("analyticsLoading")}
            showLabel
          />
        ) : series.isError ? (
          <AnalyticsError
            error={series.error}
            title={t("analyticsError")}
            onRetry={() => void series.refetch()}
            testId="worker-range-not-retained"
          />
        ) : (
          <>
            <section aria-label={t("throughput")}>
              <h3 className="worker-analytics-title">{t("throughput")}</h3>
              <RangeCaption
                range={series.data.jobs.range}
                always
                testId="worker-jobs-range-caption"
              />
              <div className="analytics-headline">
                <dl
                  className="stat-grid"
                  aria-label={t("throughputTotals")}
                >
                  <div className="stat">
                    <dt className="stat-label">{t("completed")}</dt>
                    <dd className="stat-value">
                      {f.number(series.data.jobs.totals.completed)}
                    </dd>
                  </div>
                  <div className="stat">
                    <dt className="stat-label">{t("failed")}</dt>
                    <dd className="stat-value">
                      {f.number(series.data.jobs.totals.failed)}
                    </dd>
                    <dd className="stat-hint">{t("failedHint")}</dd>
                  </div>
                </dl>
                <div className="analytics-charts">
                  <Sparkline
                    values={series.data.jobs.buckets.map(
                      (bucket) => bucket.completed,
                    )}
                    secondary={series.data.jobs.buckets.map(
                      (bucket) => bucket.failed,
                    )}
                    label={t("throughputChart", {
                      key: workerKey,
                      completed: f.number(series.data.jobs.totals.completed),
                      failed: f.number(series.data.jobs.totals.failed),
                      axis: describeAxis(series.data.jobs.range),
                    })}
                    width={240}
                  />
                </div>
              </div>
            </section>
            {series.data.busyness ? (
              <section aria-label={t("busyness")}>
                <h3 className="worker-analytics-title">{t("busyness")}</h3>
                <RangeCaption
                  range={series.data.busyness.range}
                  always
                  testId="worker-busyness-range-caption"
                />
                {series.data.busyness.totals.samples === 0 ? (
                  <p
                    className="muted"
                    data-testid="worker-busyness-no-samples"
                  >
                    {t("noSamples")}
                  </p>
                ) : (
                  <div className="analytics-headline">
                    <dl
                      className="stat-grid"
                      aria-label={t("busynessTotals")}
                    >
                      <div className="stat">
                        <dt className="stat-label">{t("meanInFlight")}</dt>
                        <dd className="stat-value">
                          {t("meanValue", {
                            mean: f.number(
                              series.data.busyness.totals.activeMean,
                              MEAN_FORMAT,
                            ),
                            concurrency: f.number(
                              series.data.busyness.totals.concurrency,
                            ),
                          })}
                        </dd>
                        <dd className="stat-hint">{t("meanHint")}</dd>
                      </div>
                      <div className="stat">
                        <dt className="stat-label">{t("mostInFlight")}</dt>
                        <dd className="stat-value">
                          {f.number(series.data.busyness.totals.activeMax)}
                        </dd>
                      </div>
                      <div className="stat">
                        <dt className="stat-label">{t("samples")}</dt>
                        <dd className="stat-value">
                          {f.number(series.data.busyness.totals.samples)}
                        </dd>
                        <dd className="stat-hint">{t("samplesHint")}</dd>
                      </div>
                    </dl>
                    <div className="analytics-charts">
                      <Sparkline
                        values={series.data.busyness.buckets.map(
                          (bucket) => bucket.activeMean,
                        )}
                        secondary={series.data.busyness.buckets.map(
                          (bucket) => bucket.concurrency,
                        )}
                        label={t("busynessChart", {
                          key: workerKey,
                          axis: describeAxis(series.data.busyness.range),
                        })}
                        width={240}
                      />
                    </div>
                  </div>
                )}
              </section>
            ) : (
              <p
                className="muted"
                data-testid="worker-busyness-absent"
              >
                {t("noBusyness")}
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
