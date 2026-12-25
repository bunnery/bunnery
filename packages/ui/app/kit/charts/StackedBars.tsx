/**
 * Series stacked per time bucket as columns, with axes (layout PR 7): a
 * value axis of round ticks with hairline gridlines, a time axis labelling
 * evenly spaced buckets, and the busiest bucket's total on its column. Each
 * bucket is a column (at most 24 px wide, its top rounded, the segments
 * apart by a surface gap); a bucket with nothing draws nothing, so a sparse
 * range reads as the few busy buckets it has rather than as a slope. A
 * dashed `overlay` series (a dry run's would-block) is a line over the
 * columns, not stacked, drawn only when it has a value. Drawn in real pixels at the element's width
 * (`useElementWidth`), so text and bars keep their size; hovering a bucket
 * shows its time and values (an SVG `<title>`), and the frame's table has
 * them all. The caller passes every bucket of its range, an empty one at 0
 * (`bucketStarts`).
 */
import type { ChartSeries } from "./chart";
import { useRef } from "react";
import {
  axisTickIndexes,
  formatAxisCount,
  formatAxisTime,
  formatCount,
  formatTime,
  niceTicks,
} from "./chart";
import { useElementWidth } from "./useElementWidth";
import { useFormat, useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** A bar's tooltip: its time, then each series' count. */
const BARS_TEXT = defineMessages("kit.bars", {
  /** The tooltip: `{time}`, then `{values}`, the series' counts. */
  point: "{time}: {values}",
  /** One series' count in the tooltip: "12 blocked". */
  value: "{count} {label}",
  /** The tooltip with the overlay's count after the series'. */
  withOverlay: "{values}; {overlay}",
});

/** One bucket: its start and each series' value. */
export interface StackedBarsPoint {
  /** The bucket's start, epoch ms. */
  readonly at: number;
  /** Each series' value, by key (absent: 0). */
  readonly values: Readonly<Record<string, number>>;
}

/** Props of {@link StackedBars}. */
export interface StackedBarsProps {
  /** The stacked series, bottom first. */
  series: readonly ChartSeries[];
  /** Every bucket of the range, oldest first. */
  points: readonly StackedBarsPoint[];
  /** The buckets' width, ms (a minute, an hour, a day): how the time axis reads. */
  bucketMs: number;
  /** A series drawn as a dashed line over the columns. */
  overlay?: ChartSeries;
  /** The chart's height, px. Default 200. */
  height?: number;
}

/** Space above the plot, for the busiest column's label. */
const TOP = 18;
/** Space under the plot, for the time axis. */
const BOTTOM = 22;
/** Space right of the plot, so the last time label is not cut. */
const RIGHT = 8;
/** The widest a column is drawn. */
const MAX_BAR = 24;
/** About how wide one character of an 11 px axis label is, px. */
const CHAR = 6.5;
/** The least space between two time labels, px. */
const LABEL_GAP = 12;
/** The width before the first measurement. */
const FALLBACK_WIDTH = 640;

/** A column's top segment: square at its foot, its top corners rounded. */
function roundedTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  const f = (n: number) => n.toFixed(1);
  return `M${f(x)},${f(y + h)} V${f(y + r)} Q${f(x)},${f(y)} ${f(x + r)},${f(y)} H${f(x + w - r)} Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + r)} V${f(y + h)} Z`;
}

/** See the module's description. */
export function StackedBars({
  series,
  points,
  bucketMs,
  overlay,
  height = 200,
}: StackedBarsProps) {
  const t = useText(BARS_TEXT);
  const { locale } = useFormat();
  const box = useRef<HTMLDivElement>(null);
  const width = useElementWidth(box, FALLBACK_WIDTH);
  const totals = points.map((point) =>
    series.reduce((sum, item) => sum + (point.values[item.key] ?? 0), 0),
  );
  const overlayValues = overlay
    ? points.map((point) => point.values[overlay.key] ?? 0)
    : [];
  const ticks = niceTicks(Math.max(0, ...totals, ...overlayValues));
  const top = ticks.at(-1)!;
  const tickLabels = ticks.map((tick) => formatAxisCount(tick, top, locale));
  const left = Math.max(...tickLabels.map((label) => label.length)) * 7 + 10;
  const plotW = Math.max(1, width - left - RIGHT);
  const plotH = Math.max(1, height - TOP - BOTTOM);
  const baseline = TOP + plotH;
  const y = (value: number) => TOP + plotH - (value / top) * plotH;
  const slot = plotW / Math.max(1, points.length);
  const gap = Math.min(2, slot * 0.25);
  const barW = Math.max(1, Math.min(MAX_BAR, slot - gap));
  const center = (index: number) => left + slot * index + slot / 2;
  const busiest = totals.reduce(
    (best, total, index) => (total > (totals[best] ?? 0) ? index : best),
    0,
  );
  // The time axis: evenly spaced buckets, as many as the longest label
  // leaves room for; a label that would still touch the one before it (the
  // day's name widens a few) is left out.
  // The first label, with its day, is the longest form.
  const longest =
    points.length === 0
      ? 0
      : Math.max(
          formatAxisTime(points[0].at, bucketMs, undefined, locale).length,
          4,
        );
  const timeLabels: {
    index: number;
    x: number;
    text: string;
    anchor: "start" | "middle" | "end";
  }[] = [];
  let previousAt: number | undefined;
  let previousEnd = -Infinity;
  for (const index of axisTickIndexes(
    points.length,
    Math.max(1, Math.floor(plotW / (longest * CHAR + LABEL_GAP))),
  )) {
    const text = formatAxisTime(points[index].at, bucketMs, previousAt, locale);
    const x = center(index);
    const w = text.length * CHAR;
    const anchor =
      x - w / 2 < 0 ? "start" : x + w / 2 > width ? "end" : "middle";
    const start = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    if (start < previousEnd + LABEL_GAP) continue;
    timeLabels.push({ index, x, text, anchor });
    previousAt = points[index].at;
    previousEnd = start + w;
  }
  const overlayLine =
    overlay === undefined ||
    points.length === 0 ||
    !overlayValues.some((value) => value > 0)
      ? ""
      : (points.length === 1
          ? [
              [left, overlayValues[0]],
              [left + plotW, overlayValues[0]],
            ]
          : overlayValues.map((value, index) => [center(index), value])
        )
          .map(([x, value]) => `${x.toFixed(1)},${y(value).toFixed(1)}`)
          .join(" ");
  const busiestX = center(busiest);
  const anchor =
    busiestX < left + 24 ? "start" : busiestX > width - 24 ? "end" : "middle";
  const list = new Intl.ListFormat(locale, { type: "unit", style: "short" });
  const valueOf = (count: number, label: string) =>
    t("value", {
      count: formatCount(count, locale),
      label: label.toLocaleLowerCase(locale),
    });
  /** A bar's tooltip. */
  const pointTitle = (point: (typeof points)[number]) => {
    const values = list.format(
      series.map((item) => valueOf(point.values[item.key] ?? 0, item.label)),
    );
    return t("point", {
      time: formatTime(point.at, locale),
      values:
        overlay === undefined
          ? values
          : t("withOverlay", {
              values,
              overlay: valueOf(point.values[overlay.key] ?? 0, overlay.label),
            }),
    });
  };
  return (
    <div
      ref={box}
      className="chart-bars"
    >
      <svg
        className="chart-svg chart-svg-axes"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        focusable="false"
      >
        {ticks.map((tick, index) => (
          <g key={tick}>
            {tick === 0 ? null : (
              <line
                className="chart-grid"
                x1={left}
                x2={left + plotW}
                y1={y(tick)}
                y2={y(tick)}
              />
            )}
            <text
              className="chart-tick"
              x={left - 6}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
            >
              {tickLabels[index]}
            </text>
          </g>
        ))}
        {points.map((point, index) => {
          let below = 0;
          const stack = series
            .map((item) => {
              const value = point.values[item.key] ?? 0;
              const from = below;
              below += value;
              return { item, from, to: below, value };
            })
            .filter((segment) => segment.value > 0);
          const x = center(index) - barW / 2;
          return (
            <g
              key={point.at}
              className="chart-column"
            >
              {stack.map((segment, at) => {
                const y0 = y(segment.to);
                const h = y(segment.from) - y0;
                return at === stack.length - 1 ? (
                  <path
                    key={segment.item.key}
                    className={`chart-bar chart-tone-${segment.item.tone}`}
                    d={roundedTop(x, y0, barW, h)}
                  />
                ) : (
                  <rect
                    key={segment.item.key}
                    className={`chart-bar chart-tone-${segment.item.tone}`}
                    x={x}
                    y={y0}
                    width={barW}
                    height={h}
                  />
                );
              })}
            </g>
          );
        })}
        <line
          className="chart-axis"
          x1={left}
          x2={left + plotW}
          y1={baseline}
          y2={baseline}
        />
        {overlayLine === "" ? null : (
          <polyline
            className={`chart-overlay chart-tone-${overlay!.tone}`}
            points={overlayLine}
          />
        )}
        {(totals[busiest] ?? 0) > 0 ? (
          <text
            className="chart-label"
            data-busiest=""
            x={busiestX}
            y={y(totals[busiest]) - 5}
            textAnchor={anchor}
          >
            {formatCount(totals[busiest], locale)}
          </text>
        ) : null}
        {timeLabels.map((label) => (
          <text
            key={points[label.index].at}
            className="chart-tick"
            x={label.x}
            y={height - 6}
            textAnchor={label.anchor}
          >
            {label.text}
          </text>
        ))}
        {points.map((point, index) => (
          <rect
            key={point.at}
            className="chart-hit"
            x={left + slot * index}
            y={TOP}
            width={slot}
            height={plotH}
          >
            <title>{pointTitle(point)}</title>
          </rect>
        ))}
      </svg>
    </div>
  );
}
