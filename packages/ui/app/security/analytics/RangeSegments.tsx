/**
 * The analytics page's range as a segmented control (layout PR 5a): the
 * four ranges an operator reaches for (1h, 24h, 7d, 30d) one press away,
 * and "Other…" opening the kit's picker for the rest (15 minutes, 6 hours, a
 * custom span). A preset applies at once; the URL keeps it (`useRange`).
 */
import type { AnalyticsPreset, AnalyticsRange } from "./range";
import { useMemo, useState } from "react";
import { Button } from "../../kit/components/Button";
import { RangePicker } from "../../kit/components/RangePicker";
import { useText } from "../../kit/i18n";
import { ANALYTICS_RANGE } from "./range";
import { ANALYTICS_RANGE_TEXT } from "./text";

/** A message of the range control's. */
type RangeKey = keyof typeof ANALYTICS_RANGE_TEXT.messages;

/** The segments: a preset and its short label's message. */
const SEGMENTS: readonly (readonly [AnalyticsPreset, RangeKey])[] = [
  [3_600, "short1h"],
  [86_400, "short24h"],
  [604_800, "short7d"],
  [2_592_000, "short30d"],
];

/** Each preset's label's message. */
const PRESET_KEYS = {
  900: "last15Minutes",
  3_600: "lastHour",
  21_600: "last6Hours",
  86_400: "last24Hours",
  604_800: "last7Days",
  2_592_000: "last30Days",
} as const satisfies Record<AnalyticsPreset, RangeKey>;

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
  const t = useText(ANALYTICS_RANGE_TEXT);
  // The page's range model with its presets named in the locale shown.
  const model = useMemo(
    () => ({
      ...ANALYTICS_RANGE,
      labels: {
        900: t(PRESET_KEYS[900]),
        3_600: t(PRESET_KEYS[3_600]),
        21_600: t(PRESET_KEYS[21_600]),
        86_400: t(PRESET_KEYS[86_400]),
        604_800: t(PRESET_KEYS[604_800]),
        2_592_000: t(PRESET_KEYS[2_592_000]),
      },
    }),
    [t],
  );
  return (
    <div
      className="range-segments"
      role="group"
      aria-label={t("label")}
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
              title={model.labels[seconds]}
              onClick={() => {
                setOther(false);
                onChange({ kind: "preset", seconds });
              }}
            >
              {t(short)}
            </Button>
          );
        })}
        <Button
          variant={other ? "primary" : "secondary"}
          className="btn-sm"
          aria-pressed={other}
          onClick={() => setOther((open) => !open)}
        >
          {t("other")}
        </Button>
      </div>
      {other ? (
        <RangePicker
          model={model}
          range={range}
          onChange={onChange}
          label={t("otherLabel")}
        />
      ) : null}
    </div>
  );
}
