/** A sparkline's points (moved from the jobs app with the Sparkline, PR-U2). */
/** Inner padding, so a stroke at the extremes is not clipped. */
export const SPARK_PAD = 2;

/**
 * An SVG polyline `points` string for a series scaled to `max`. A single
 * value is a level line across the whole width: a polyline of one point
 * draws nothing (#933).
 */
export function sparkPoints(
  given: readonly number[],
  max: number,
  width: number,
  height: number,
): string {
  if (given.length === 0) {
    return "";
  }
  const values = given.length === 1 ? [given[0]!, given[0]!] : given;
  const innerW = width - SPARK_PAD * 2;
  const innerH = height - SPARK_PAD * 2;
  const step = innerW / (values.length - 1);
  return values
    .map((value, index) => {
      const x = SPARK_PAD + index * step;
      const y = SPARK_PAD + innerH - (max > 0 ? (value / max) * innerH : 0);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/** One column of a bar sparkline. */
export interface SparkBar {
  /** The value's index in the series. */
  readonly index: number;
  /** Its left edge. */
  readonly x: number;
  /** Its top. */
  readonly y: number;
  /** Its width. */
  readonly width: number;
  /** Its height (at least 1, so a small value still shows). */
  readonly height: number;
}

/**
 * A bar sparkline's columns (layout PR 7): one slot per value across the
 * box, a column in each non-zero one, apart by a 1 px gap where the slot
 * has room for it; a 0 draws nothing.
 */
export function sparkBars(
  values: readonly number[],
  max: number,
  width: number,
  height: number,
): SparkBar[] {
  if (values.length === 0 || !(max > 0)) return [];
  const innerW = width - SPARK_PAD * 2;
  const innerH = height - SPARK_PAD * 2;
  const slot = innerW / values.length;
  const barW = Math.max(0.5, slot > 2 ? slot - 1 : slot);
  const bars: SparkBar[] = [];
  values.forEach((value, index) => {
    if (!(value > 0)) return;
    const h = Math.max(1, (value / max) * innerH);
    bars.push({
      index,
      x: Number((SPARK_PAD + index * slot).toFixed(1)),
      y: Number((SPARK_PAD + innerH - h).toFixed(1)),
      width: Number(barW.toFixed(1)),
      height: Number(h.toFixed(1)),
    });
  });
  return bars;
}
