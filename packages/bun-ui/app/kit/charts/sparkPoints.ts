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
