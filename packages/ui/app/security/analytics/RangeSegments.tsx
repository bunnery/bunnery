/**
 * The analytics page's range as a segmented control (layout PR 5a): the
 * four ranges an operator reaches for (1h, 24h, 7d, 30d) one press away,
 * and "Other…" opening the kit's picker for the rest (15 minutes, 6 hours, a
 * custom span). A preset applies at once; the URL keeps it (`useRange`).
 */
import type { AnalyticsPreset, AnalyticsRange } from "./range";
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { RangePicker } from "../../kit/components/RangePicker";
import { ANALYTICS_RANGE } from "./range";

/** The segments: a preset and its short label. */
const SEGMENTS: readonly (readonly [AnalyticsPreset, string])[] = [
  [3_600, "1h"],
  [86_400, "24h"],
  [604_800, "7d"],
  [2_592_000, "30d"],
];

/** Whether a range is one of the segments. */
function isSegment(range: AnalyticsRange): boolean {
  return (
    range.kind === "preset" &&
    SEGMENTS.some(([seconds]) => seconds === range.seconds)
  );
}

/** Props of {@link RangeSegments}. */
export interface RangeSegmentsProps {
  /** The range in force. */
  range: AnalyticsRange;
  /** Called with the range the operator chose. */
  onChange: (range: AnalyticsRange) => void;
}

/** See the module's description. */
export function RangeSegments({ range, onChange }: RangeSegmentsProps) {
  const [other, setOther] = useState(() => !isSegment(range));
  return (
    <div
      className="range-segments"
      role="group"
      aria-label="Analytics range"
    >
      <div className="range-segments-bar">
        {SEGMENTS.map(([seconds, short]) => {
          const on =
            !other && range.kind === "preset" && range.seconds === seconds;
          return (
            <Button
              key={seconds}
              variant={on ? "primary" : "secondary"}
              className="btn-sm"
              aria-pressed={on}
              title={ANALYTICS_RANGE.labels[seconds]}
              onClick={() => {
                setOther(false);
                onChange({ kind: "preset", seconds });
              }}
            >
              {short}
            </Button>
          );
        })}
        <Button
          variant={other ? "primary" : "secondary"}
          className="btn-sm"
          aria-pressed={other}
          onClick={() => setOther((open) => !open)}
        >
          Other…
        </Button>
      </div>
      {other ? (
        <RangePicker
          model={ANALYTICS_RANGE}
          range={range}
          onChange={onChange}
          label="Other analytics range"
        />
      ) : null}
    </div>
  );
}
