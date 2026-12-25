/**
 * What the kit's charts share (PR-U2): series tones, which the stylesheet
 * maps to the `--chart-*` colour aliases (tokens.css, held to 3:1 against
 * the surface in both schemes), and the number and time formats the
 * summaries and tables use. No inline style anywhere (the shell's CSP is
 * `style-src 'self'`): geometry is SVG attributes, colour is a class.
 */

/** A series' colour, by meaning. */
export type ChartTone =
  "allow" | "block" | "challenge" | "delay" | "dryrun" | "log" | "other";

/** Every tone, for a legend's order and the tests. */
export const CHART_TONES: readonly ChartTone[] = Object.freeze([
  "allow",
  "block",
  "challenge",
  "delay",
  "dryrun",
  "log",
  "other",
]);

/** A series of a chart. */
export interface ChartSeries {
  /** Its key in each point's values. */
  readonly key: string;
  /** How it reads in the legend and the table. */
  readonly label: string;
  /** Its colour. */
  readonly tone: ChartTone;
}

/** A count as it reads: `1,234`; in `locale`, the browser's when omitted. */
export function formatCount(value: number, locale?: string): string {
  return Math.round(value).toLocaleString(locale);
}

/** A share as it reads: `12.5%`; in `locale` when given (its digits and its percent sign). */
export function formatShare(value: number, locale?: string): string {
  const digits = value >= 0.1 || value === 0 ? 0 : 1;
  return locale === undefined
    ? `${(value * 100).toFixed(digits)}%`
    : new Intl.NumberFormat(locale, {
        style: "percent",
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(value);
}

/** An instant as a chart's table reads it; in `locale`, the browser's when omitted. */
export function formatTime(at: number, locale?: string): string {
  return new Date(at).toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** The step (0 to 4) of `value` against `max`: 0 only for nothing. */
export function heatStep(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4)));
}

/**
 * The start of every bucket `width` ms wide that `[from, to)` touches,
 * oldest first: the first aligned down to `width`, as a counter read aligns
 * its `from`. A chart draws these, a bucket with no point at 0, so a range's
 * gaps and a lone busy bucket read as they are. Nothing for an empty range
 * or a width that is not positive.
 */
export function bucketStarts(
  from: number,
  to: number,
  width: number,
): number[] {
  const starts: number[] = [];
  if (!(width > 0) || !(to > from)) return starts;
  for (let at = Math.floor(from / width) * width; at < to; at += width)
    starts.push(at);
  return starts;
}

/**
 * A value axis's ticks from 0 to at least `max` (layout PR 7): equal steps
 * of 1, 2 or 5 × 10ⁿ (whole numbers, as counts are), at most `count`
 * intervals, the last at or above `max`. Nothing to draw (`max` 0 or less)
 * still gets an axis, `[0, 1]`.
 */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  let step = 10 * magnitude;
  for (const multiple of [1, 2, 5]) {
    if (multiple * magnitude >= rough) {
      step = multiple * magnitude;
      break;
    }
  }
  step = Math.max(1, step);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let at = 0; at <= top; at += step) ticks.push(at);
  return ticks;
}

/**
 * A value axis's label (layout PR 7): in full while the axis stays under
 * 10,000 (`2,500`), compact on an axis that reaches it (`25K`), so one
 * axis has one style. `top` is the axis's last tick.
 */
export function formatAxisCount(
  value: number,
  top: number,
  locale?: string,
): string {
  return top < 10_000
    ? formatCount(value, locale)
    : new Intl.NumberFormat(locale, {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value);
}

/**
 * A time axis's label for the bucket starting `at` (layout PR 7): the day
 * for day buckets (`Dec 2`); for finer ones the clock time (`8 PM`, or
 * `8:05 PM` for minutes), with the day in front only where it changes from
 * the `previous` label's (and on the first), so a long range still says
 * which day each hour is without repeating it on every label.
 */
export function formatAxisTime(
  at: number,
  bucketMs: number,
  previous?: number,
  locale?: string,
): string {
  const date = new Date(at);
  const day = date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });
  if (bucketMs >= 86_400_000) return day;
  const time = date.toLocaleTimeString(
    locale,
    bucketMs >= 3_600_000
      ? { hour: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  return previous === undefined ||
    new Date(previous).toDateString() !== date.toDateString()
    ? `${day}, ${time}`
    : time;
}

/**
 * Which of `count` buckets a time axis labels, at most `most` of them
 * (layout PR 7): every `step`-th from the first, so the labels are evenly
 * spaced and never crowd. None for no bucket.
 */
export function axisTickIndexes(count: number, most: number): number[] {
  if (count <= 0) return [];
  const step = Math.max(1, Math.ceil(count / Math.max(1, most)));
  const indexes: number[] = [];
  for (let index = 0; index < count; index += step) indexes.push(index);
  return indexes;
}
