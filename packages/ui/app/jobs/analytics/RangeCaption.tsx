import type { AnalyticsRangeDto } from "../api/types";
import { useText } from "../../kit/i18n";
import { describeResolution } from "../api/analytics";
import { ANALYTICS_TEXT } from "./text";

/**
 * What one section is actually showing, taken from the response's own
 * `range` — never from what the request asked for.
 *
 * It is how a user learns that the 10-minute preset came back at minute
 * buckets: the server serves the finest resolution it can keep for the whole
 * span, says so in `resolution`, and explains the difference with `clamped`
 * and `reason`. Without a caption a chart is quietly labelled with a range it
 * does not cover.
 */

/** The caption each `AnalyticsClampReason` reads as, with the resolution served filled in. */
const REASONS: Readonly<
  Record<
    string,
    | "clampedRetention"
    | "clampedMaxBuckets"
    | "clampedResolution"
    | "clampedDriver"
  >
> = {
  retention: "clampedRetention",
  maxBuckets: "clampedMaxBuckets",
  resolution: "clampedResolution",
  driver: "clampedDriver",
};

/** Props of {@link RangeCaption}. */
export interface RangeCaptionProps {
  /**
   * The range the response reports. `undefined` while the read is in flight
   * or failed, which renders nothing.
   */
  range: AnalyticsRangeDto | undefined;
  /**
   * Also caption an unclamped response, saying which buckets it is drawn at.
   * Defaults to `false`: a response that covers exactly what was asked for
   * needs no explanation.
   */
  always?: boolean;
  /** Test id on the caption. Defaults to `range-caption`. */
  testId?: string;
}

/** Says what a section is showing when that is not what was asked for. */
export function RangeCaption({
  range,
  always = false,
  testId = "range-caption",
}: RangeCaptionProps) {
  const t = useText(ANALYTICS_TEXT);
  if (!range) {
    return null;
  }
  if (!range.clamped) {
    return always ? (
      <p
        className="range-caption"
        data-testid={testId}
      >
        {t("shownIn", { resolution: describeResolution(range) })}
      </p>
    ) : null;
  }
  const explain =
    range.reason && Object.hasOwn(REASONS, range.reason)
      ? REASONS[range.reason]
      : "clampedOther";
  return (
    <p
      className="range-caption"
      data-testid={testId}
      data-clamp-reason={range.reason ?? "unknown"}
    >
      {t(explain, { resolution: describeResolution(range) })}
    </p>
  );
}
