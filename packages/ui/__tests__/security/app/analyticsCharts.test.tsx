/**
 * The analytics page's charts over time (#933, layout PR 7): every bucket
 * of the range is drawn and listed, an empty one at 0, and a lone bucket is
 * drawn visibly. The axis helpers; the kit's StackedBars (columns, axes,
 * the busiest total) and sparkline (line and bars) with 0, 1, 2, gapped and
 * many points; the traffic chart, the per-rule and top offenders'
 * sparklines and the ban timeline over a range with one busy bucket. Each
 * asserts the marks drawn (a column's size, a polyline's distinct x, the
 * heat cells), with controls on the measures themselves.
 */
import { describe, expect, it } from "bun:test";
import {
  axisTickIndexes,
  bucketStarts,
  formatAxisCount,
  niceTicks,
} from "../../../app/kit/charts/chart";
import { sparkBars, sparkPoints } from "../../../app/kit/charts/sparkPoints";
import { StackedBars } from "../../../app/kit/charts/StackedBars";
import { rangeBuckets } from "../../../app/security/analytics/api";
import { expectAbsent } from "../../harness/assert";
import {
  fireEvent,
  LOADED,
  page,
  render,
  setupDom,
  waitFor,
  within,
} from "./dom";
import { analyticsRoutes, T0 } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

const H = 3_600_000;

/** A polygon's or polyline's vertices. */
function vertices(points: string | null): [number, number][] {
  return (points ?? "")
    .trim()
    .split(/\s+/)
    .filter((pair) => pair !== "")
    .map((pair) => pair.split(",").map(Number) as [number, number]);
}

/** How many distinct x a polyline has: under 2, it draws nothing. */
function distinctX(points: string | null): number {
  return new Set(vertices(points).map(([x]) => x)).size;
}

/** The series every StackedBars case draws. */
const SERIES = [
  { key: "allow", label: "Allowed", tone: "allow" },
  { key: "block", label: "Blocked", tone: "block" },
] as const;

/** A mark's box: a rect's attributes, or a path's extent from its numbers. */
function boxOf(mark: Element): { x: number; y: number; w: number; h: number } {
  if (mark.tagName.toLowerCase() === "rect")
    return {
      x: Number(mark.getAttribute("x")),
      y: Number(mark.getAttribute("y")),
      w: Number(mark.getAttribute("width")),
      h: Number(mark.getAttribute("height")),
    };
  const numbers = (mark.getAttribute("d") ?? "")
    .match(/-?\d+(?:\.\d+)?/g)!
    .map(Number);
  // M x,y+h V y+r Q x,y x+r,y H x+w-r Q x+w,y x+w,y+r V y+h Z
  const [x, bottom] = [numbers[0], numbers[1]];
  const yTop = numbers[4];
  const right = numbers[10];
  return { x, y: yTop, w: right - x, h: bottom - yTop };
}

/** Renders a StackedBars; its columns (each a list of its marks), and the svg. */
function bars(
  points: { at: number; values: Record<string, number> }[],
  bucketMs = H,
) {
  const { container } = render(
    <StackedBars
      series={SERIES}
      points={points}
      bucketMs={bucketMs}
      overlay={{ key: "dry", label: "Dry", tone: "dryrun" }}
    />,
  );
  const svg = container.querySelector("svg")!;
  return {
    columns: [...svg.querySelectorAll(".chart-column")].map((column) => [
      ...column.querySelectorAll(".chart-bar"),
    ]),
    overlay:
      svg.querySelector(".chart-overlay")?.getAttribute("points") ?? null,
    svg,
  };
}

describe("the measures (controls)", () => {
  it("a one-point line has one x and a real one two; a path's box is read from its numbers", () => {
    // The line the old sparkline drew for one bucket (#933).
    expect(distinctX("320.0,4.0 320.0,176.0")).toBe(1);
    expect(distinctX("4,4 636,4")).toBe(2);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute(
      "d",
      "M10.0,50.0 V24.0 Q10.0,20.0 14.0,20.0 H26.0 Q30.0,20.0 30.0,24.0 V50.0 Z",
    );
    expect(boxOf(path)).toEqual({ x: 10, y: 20, w: 20, h: 30 });
  });
});

describe("the axis helpers", () => {
  it("round ticks from 0 past the largest value, at most four steps; an empty axis still has one", () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(4)).toEqual([0, 1, 2, 3, 4]);
    expect(niceTicks(15)).toEqual([0, 5, 10, 15]);
    expect(niceTicks(13_791)).toEqual([0, 5000, 10_000, 15_000]);
    expect(niceTicks(0.4)).toEqual([0, 1]);
  });

  it("labels in full under 10,000, compact on an axis that reaches it", () => {
    expect(formatAxisCount(2500, 5000)).toBe((2500).toLocaleString());
    expect(formatAxisCount(25_000, 30_000)).toBe(
      new Intl.NumberFormat(undefined, { notation: "compact" }).format(25_000),
    );
  });

  it("labels evenly spaced buckets, never more than asked", () => {
    expect(axisTickIndexes(25, 6)).toEqual([0, 5, 10, 15, 20]);
    expect(axisTickIndexes(3, 10)).toEqual([0, 1, 2]);
    expect(axisTickIndexes(0, 10)).toEqual([]);
  });
});

describe("bucketStarts and rangeBuckets", () => {
  it("every bucket the range touches, the first aligned down, the end exclusive", () => {
    expect(bucketStarts(90, 400, 100)).toEqual([0, 100, 200, 300]);
    expect(bucketStarts(100, 400, 100)).toEqual([100, 200, 300]);
    expect(bucketStarts(100, 401, 100)).toEqual([100, 200, 300, 400]);
    // The controls: an empty range, a width that is not positive.
    expect(bucketStarts(400, 400, 100)).toEqual([]);
    expect(bucketStarts(0, 400, 0)).toEqual([]);
  });

  it("a 24-hour range at the hour tier is its 25 touched hours, with any other bucket a point names", () => {
    const now = 100 * H + 1_234;
    const hours = rangeBuckets(
      { kind: "preset", seconds: 86_400 },
      "hour",
      now,
    );
    expect(hours).toHaveLength(25);
    expect(hours[0]).toBe(76 * H);
    expect(hours.at(-1)).toBe(100 * H);
    // A point a later read brought in is kept, in order.
    expect(
      rangeBuckets({ kind: "preset", seconds: 86_400 }, "hour", now, [
        101 * H,
      ]).at(-1),
    ).toBe(101 * H);
  });
});

describe("StackedBars", () => {
  it("draws no column for no point, and still draws its axis", () => {
    const { columns, svg } = bars([]);
    expect(columns).toEqual([]);
    expectAbsent(svg.querySelector(".chart-overlay"), "the overlay line");
    expect(svg.querySelector(".chart-axis")).toBeTruthy();
  });

  it("draws one bucket as a visible column, its overlay across the width (#933)", () => {
    const { columns, overlay, svg } = bars([
      { at: T0, values: { allow: 13_791, block: 4_236, dry: 859 } },
    ]);
    expect(columns).toHaveLength(1);
    const [allow, block] = columns[0].map(boxOf);
    expect(allow.w).toBeGreaterThan(0);
    expect(allow.w).toBeLessThanOrEqual(24);
    expect(allow.h).toBeGreaterThan(0);
    expect(block.h).toBeGreaterThan(0);
    // Stacked: the blocked segment sits on the allowed one.
    expect(block.y).toBeLessThan(allow.y);
    expect(distinctX(overlay)).toBe(2);
    expect(svg.querySelector("[data-busiest]")!.textContent).toBe(
      (18_027).toLocaleString(),
    );
  });

  it("rounds only a column's top segment", () => {
    const { columns } = bars([{ at: T0, values: { allow: 10, block: 5 } }]);
    expect(columns[0].map((mark) => mark.tagName.toLowerCase())).toEqual([
      "rect",
      "path",
    ]);
  });

  it("a gap's zero bucket draws nothing there; its neighbours draw", () => {
    const { columns } = bars([
      { at: T0, values: { allow: 10 } },
      { at: T0 + H, values: {} },
      { at: T0 + 2 * H, values: { allow: 4 } },
    ]);
    expect(columns.map((marks) => marks.length)).toEqual([1, 0, 1]);
    // The taller column is the busier one.
    expect(boxOf(columns[0][0]).h).toBeGreaterThan(boxOf(columns[2][0]).h);
  });

  it("draws many buckets, a column slot and a hover target each, the axes labelled", () => {
    const points = Array.from({ length: 25 }, (_, index) => ({
      at: T0 + index * H,
      values: { allow: index % 3 },
    }));
    const { columns, svg } = bars(points);
    expect(columns).toHaveLength(25);
    expect(columns.filter((marks) => marks.length > 0)).toHaveLength(16);
    const hits = svg.querySelectorAll(".chart-hit");
    expect(hits).toHaveLength(25);
    expect(hits[1].querySelector("title")!.textContent).toContain(
      "1 allowed, 0 blocked; 0 dry",
    );
    // The value axis: 0, 1, 2, its gridlines above 0.
    const ticks = [...svg.querySelectorAll(".chart-tick")].map(
      (tick) => tick.textContent,
    );
    expect(ticks.slice(0, 3)).toEqual(["0", "1", "2"]);
    expect(svg.querySelectorAll(".chart-grid")).toHaveLength(2);
    // The time axis: some buckets labelled, never all 25 at this width.
    const times = ticks.slice(3);
    expect(times.length).toBeGreaterThan(1);
    expect(times.length).toBeLessThan(25);
  });
});

describe("sparkBars", () => {
  it("a column per non-zero value, nothing for a 0 or an empty series", () => {
    const columns = sparkBars([0, 5, 0, 10], 10, 104, 24);
    expect(columns.map((bar) => bar.index)).toEqual([1, 3]);
    expect(columns[1].height).toBeGreaterThan(columns[0].height);
    expect(columns[0].width).toBeGreaterThan(0);
    expect(sparkBars([], 10, 104, 24)).toEqual([]);
    expect(sparkBars([0, 0], 0, 104, 24)).toEqual([]);
  });
});

describe("sparkPoints", () => {
  it("a single value is a level line across the box (#933); none is nothing", () => {
    expect(sparkPoints([5], 10, 104, 24)).toBe("2.0,12.0 102.0,12.0");
    expect(distinctX(sparkPoints([5], 10, 104, 24))).toBe(2);
    expect(sparkPoints([], 10, 104, 24)).toBe("");
    expect(sparkPoints([0, 5, 0], 5, 104, 24)).toBe(
      "2.0,22.0 52.0,2.0 102.0,22.0",
    );
  });
});

/** The table rows (header off) of a chart frame, after pressing Table. */
async function tableRows(chart: HTMLElement): Promise<string[][]> {
  fireEvent.click(within(chart).getByRole("button", { name: "Table" }));
  const table = await within(chart).findByRole("table", {}, LOADED);
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? ""),
    );
}

describe("the traffic chart", () => {
  it("one busy hour in a 24-hour range: every hour a slot and a row, the busy one a column with its total (#933)", async () => {
    renderApp();
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const svg = within(chart).getByRole("img").querySelector("svg")!;
    // A column slot a bucket: the range's 24 or 25 touched hours.
    const columns = [...svg.querySelectorAll(".chart-column")];
    const buckets = columns.length;
    expect(buckets === 24 || buckets === 25).toBe(true);
    const drawn = columns.filter((column) => column.childElementCount > 0);
    expect(drawn).toHaveLength(1);
    expect(
      boxOf(drawn[0].querySelector(".chart-tone-allow")!).h,
    ).toBeGreaterThan(0);
    expect(svg.querySelector("[data-busiest]")!.textContent).toBe("15");
    expect(chart.textContent).toContain("15 requests: 12 allowed");
    expect(chart.textContent).toContain(`The busiest hour of ${buckets}:`);
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(buckets);
    const busy = rows.filter((row) => row[1] !== "0");
    expect(busy).toHaveLength(1);
    expect(busy[0].slice(1, 6)).toEqual(["12", "0", "0", "0", "3"]);
  });

  it("two hours, and two with a gap between: the gap's hours listed at 0", async () => {
    renderApp({
      routes: analyticsRoutes({
        series: {
          requests: [
            { at: T0 - 5 * H, dims: { action: "allow" }, value: 7 },
            { at: T0 - 4 * H, dims: { action: "allow" }, value: 2 },
            { at: T0, dims: { action: "block" }, value: 3 },
          ],
        },
      }),
    });
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const rows = await tableRows(chart);
    const first = rows.findIndex((row) => row[1] === "7");
    // T0-5h, T0-4h, then three empty hours, then T0.
    expect(rows.slice(first, first + 6).map((row) => [row[1], row[5]])).toEqual(
      [
        ["7", "0"],
        ["2", "0"],
        ["0", "0"],
        ["0", "0"],
        ["0", "0"],
        ["0", "3"],
      ],
    );
  });

  it("many hours: one row and one column slot each", async () => {
    renderApp({
      routes: analyticsRoutes({
        series: {
          requests: Array.from({ length: 20 }, (_, index) => ({
            at: T0 - index * H,
            dims: { action: "allow" },
            value: index + 1,
          })),
        },
      }),
    });
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const svg = within(chart).getByRole("img").querySelector("svg")!;
    const columns = [...svg.querySelectorAll(".chart-column")];
    expect(
      columns.filter((column) => column.childElementCount > 0),
    ).toHaveLength(20);
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(columns.length);
    expect(rows.filter((row) => row[1] !== "0")).toHaveLength(20);
  });

  it("a range one bucket wide draws its one bucket as a visible column", async () => {
    renderApp({
      path: `/?range=${T0}-${T0 + 60_000}`,
      routes: analyticsRoutes({
        series: { requests: [{ at: T0, dims: { action: "allow" }, value: 4 }] },
      }),
    });
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const svg = within(chart).getByRole("img").querySelector("svg")!;
    const columns = svg.querySelectorAll(".chart-column");
    expect(columns).toHaveLength(1);
    const box = boxOf(columns[0].querySelector(".chart-tone-allow")!);
    expect(box.w).toBeGreaterThan(0);
    expect(box.h).toBeGreaterThan(0);
    expect(await tableRows(chart)).toHaveLength(1);
  });

  it("all zeros: the chart says so instead of drawing a baseline", async () => {
    renderApp({ routes: analyticsRoutes({ series: { requests: [] } }) });
    const panel = await page().findByTestId("panel-traffic", {}, LOADED);
    await within(panel).findByText("Nothing in this range.", {}, LOADED);
    expectAbsent(
      within(panel).queryByRole("button", { name: "Table" }),
      "the Table button",
    );
  });
});

describe("the sparklines and the ban timeline", () => {
  it("a rule's trend over one busy hour is one column, in that hour's slot of the range (layout PR 7)", async () => {
    renderApp({
      routes: analyticsRoutes({
        series: {
          requests: [],
          rules: [
            { at: T0, dims: { rule: "rule:a", action: "block" }, value: 2 },
          ],
        },
      }),
    });
    const panel = await page().findByTestId("panel-rules", {}, LOADED);
    const spark = await within(panel).findByRole(
      "img",
      { name: "rule:a: hits over the range" },
      LOADED,
    );
    const columns = [...spark.querySelectorAll(".sparkline-bar")];
    expect(columns).toHaveLength(1);
    expectAbsent(spark.querySelector(".sparkline-primary"), "a line");
    // A slot each for the range's 24 or 25 hours, the column in T0's: two
    // hours before this one when the fixtures loaded, three if the hour has
    // turned since (a serial run that crosses an hour).
    const width = Number(spark.getAttribute("width"));
    // A column is its slot less a 1 px gap.
    const slots = Math.round(
      (width - 4) / (Number(columns[0].getAttribute("width")) + 1),
    );
    expect(slots === 24 || slots === 25).toBe(true);
    const x = Number(columns[0].getAttribute("x"));
    const hoursBack = (Math.floor(Date.now() / H) * H - T0) / H;
    expect(Math.round((x - 2) / ((width - 4) / slots))).toBe(
      slots - 1 - hoursBack,
    );
  });

  it("an offender's refusals by hour, one busy hour: one full-height column in that hour's slot", async () => {
    renderApp({
      routes: analyticsRoutes({
        series: {
          "refused.hourly": [
            { at: T0, dims: { kind: "ip", subject: "203.0.113.7" }, value: 40 },
          ],
        },
        top: {
          "top.refused": [
            { dims: { kind: "ip", subject: "203.0.113.7" }, value: 40 },
          ],
        },
      }),
    });
    const panel = await page().findByTestId("panel-offenders", {}, LOADED);
    const spark = await within(panel).findByRole(
      "img",
      { name: "203.0.113.7: refusals by hour" },
      LOADED,
    );
    await within(panel).findByText("203.0.113.7", {}, LOADED);
    const read = () => [...spark.querySelectorAll(".sparkline-bar")];
    await waitFor(() => expect(read()).toHaveLength(1), LOADED);
    const column = read()[0];
    // The busiest value reaches the top of the box (2 px padding each side).
    expect(Number(column.getAttribute("y"))).toBe(2);
    expect(Number(column.getAttribute("height"))).toBe(
      Number(spark.getAttribute("height")) - 4,
    );
  });

  it("the ban timeline has a cell and a row for every hour, the busy one shaded", async () => {
    renderApp({
      routes: {
        "GET /analytics/bans": {
          body: {
            bucketMs: H,
            points: [{ at: T0, created: { manual: 2 }, lifted: 1 }],
            active: 2,
            truncated: false,
          },
        },
      },
    });
    const chart = await page().findByTestId("bans-chart", {}, LOADED);
    const strips = within(chart).getByRole("img").querySelectorAll("svg");
    const made = [...strips[0].querySelectorAll("rect")];
    expect(made.length === 24 || made.length === 25).toBe(true);
    expect(
      made.filter((cell) => !cell.classList.contains("heat-0")),
    ).toHaveLength(1);
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(made.length);
    expect(rows.filter((row) => row[1] !== "0")).toEqual([
      [rows.find((row) => row[1] !== "0")![0], "2", "1"],
    ]);
  });
});
