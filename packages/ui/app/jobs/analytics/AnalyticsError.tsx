import type { ReactNode } from "react";
import { useFormat, useText } from "../../kit/i18n";
import { isRangeNotRetained } from "../api/analytics";
import { isApiError } from "../api/errors";
import { ErrorView } from "../components/ErrorView";
import { ANALYTICS_TEXT } from "./text";

/**
 * A failed analytics read, with the one failure that is not a failure told
 * apart: `RANGE_NOT_RETAINED`.
 *
 * The API answers 400 `RANGE_NOT_RETAINED` when the **whole** range is older
 * than it keeps — deliberately, because a 200 with an empty series would read
 * as "nothing happened". So the UI must not read it as "something broke"
 * either: it says the numbers are gone, from when they are kept, and what to
 * do, and offers no Retry (the same range would fail the same way). Any other
 * error renders as the usual {@link ErrorView}.
 */

/** The `context` a `RANGE_NOT_RETAINED` problem carries. */
interface NotRetainedContext {
  /** The oldest instant kept, epoch ms. */
  retainedFrom?: number;
  /** The resolution, in seconds, that instant is the retention of. */
  resolution?: number;
}

/** Props of {@link AnalyticsError}. */
export interface AnalyticsErrorProps {
  /** What the read failed with. */
  error: unknown;
  /** The heading for any other failure, e.g. "Could not load worker analytics". */
  title: string;
  /** Retries the read; offered for any failure but `RANGE_NOT_RETAINED`. */
  onRetry: () => void;
  /** Test id on the explanation. Defaults to `range-not-retained`. */
  testId?: string;
}

/** A failed analytics read: an explanation for an unretained range, an {@link ErrorView} otherwise. */
export function AnalyticsError({
  error,
  title,
  onRetry,
  testId = "range-not-retained",
}: AnalyticsErrorProps) {
  const t = useText(ANALYTICS_TEXT);
  const f = useFormat();
  if (!isApiError(error) || !isRangeNotRetained(error)) {
    return (
      <ErrorView
        error={error}
        title={title}
        onRetry={onRetry}
      />
    );
  }
  const context = error.context as NotRetainedContext;
  const kept =
    typeof context.retainedFrom === "number" &&
    Number.isFinite(context.retainedFrom)
      ? f.dateTime(context.retainedFrom, "medium", "short")
      : null;
  return (
    <div
      className="range-not-retained"
      role="note"
      data-testid={testId}
    >
      <p className="range-not-retained-title">{t("notRetainedTitle")}</p>
      <p className="range-not-retained-detail">
        {kept
          ? t.rich("notRetainedDetailFrom", {
              from: kept,
              time: renderTime,
            })
          : t("notRetainedDetail")}
      </p>
    </div>
  );
}

/** The message's `time` tag, around the oldest figure's date. */
function renderTime(children: ReactNode): ReactNode {
  return <time>{children}</time>;
}
