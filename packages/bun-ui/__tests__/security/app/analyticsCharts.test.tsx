/**
 * The analytics page's charts over time (#933): every bucket of the range is
 * drawn and listed, an empty one at 0, and a lone bucket is drawn visibly.
 * The kit's StackedArea and sparkline with 0, 1, 2, gapped and many points;
 * the traffic chart, the per-rule and top offenders' sparklines and the ban
 * timeline over a range with one busy bucket. Each asserts the marks drawn
 * (a polygon's area, a polyline's distinct x, the heat cells), with
 * controls on the measures themselves.
 */
import { describe, expect, it } from "bun:test";
import { bucketStarts } from "../../../app/kit/charts/chart";
import { sparkPoints } from "../../../app/kit/charts/sparkPoints";
import { StackedArea } from "../../../app/kit/charts/StackedArea";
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

/** A polygon's area (the shoelace formula): 0 for a sliver nothing shows of. */
function area(points: string | null): number {
  const v = vertices(points);
  let twice = 0;
  for (let i = 0; i < v.length; i++) {
    const [x1, y1] = v[i]!;
    const [x2, y2] = v[(i + 1) % v.length]!;
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2;
}

/** How many distinct x a polyline has: under 2, it draws nothing. */
function distinctX(points: string | null): number {
  return new Set(vertices(points).map(([x]) => x)).size;
}

/** The series every StackedArea case draws. */
const SERIES = [
  { key: "allow", label: "Allowed", tone: "allow" },
  { key: "block", label: "Blocked", tone: "block" },
] as const;

/** Renders a StackedArea; its allowed layer's polygon and the overlay's polyline. */
function stacked(points: { at: number; values: Record<string, number> }[]) {
  const { container } = render(
    <StackedArea
      series={SERIES}
      points={points}
      overlay={{ key: "dry", label: "Dry", tone: "dryrun" }}
    />,
  );
  const svg = container.querySelector("svg")!;
  return {
    allow: svg
      .querySelector(".chart-area.chart-tone-allow")!
      .getAttribute("points"),
    block: svg
      .querySelector(".chart-area.chart-tone-block")!
      .getAttribute("points"),
    overlay:
      svg.querySelector(".chart-overlay")?.getAttribute("points") ?? null,
    svg,
  };
}

describe("the measures (controls)", () => {
  it("a zero-width polygon has no area and a one-point line one x; a real one has both", () => {
    // The shape the old StackedArea drew for one bucket (#933).
    expect(area("320.0,4.0 320.0,176.0")).toBe(0);
    expect(distinctX("320.0,4.0 320.0,176.0")).toBe(1);
    expect(area("4,4 636,4 636,176 4,176")).toBeGreaterThan(0);
    expect(distinctX("4,4 636,4")).toBe(2);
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

describe("StackedArea", () => {
  it("draws nothing to stack for no point", () => {
    const { allow, overlay } = stacked([]);
    expect(area(allow)).toBe(0);
    expect(vertices(overlay)).toEqual([]);
  });

  it("draws one bucket across the whole width (#933)", () => {
    const { allow, block, overlay } = stacked([
      { at: T0, values: { allow: 13_791, block: 4_236, dry: 859 } },
    ]);
    expect(area(allow)).toBeGreaterThan(0);
    expect(area(block)).toBeGreaterThan(0);
    expect(distinctX(allow)).toBe(2);
    expect(distinctX(overlay)).toBe(2);
  });

  it("draws two buckets, each layer from edge to edge", () => {
    const { allow, overlay } = stacked([
      { at: T0, values: { allow: 10, dry: 1 } },
      { at: T0 + H, values: { allow: 4, dry: 2 } },
    ]);
    expect(area(allow)).toBeGreaterThan(0);
    expect(distinctX(overlay)).toBe(2);
  });

  it("a gap's zero bucket takes the stack to the baseline there", () => {
    const { allow, svg } = stacked([
      { at: T0, values: { allow: 10 } },
      { at: T0 + H, values: {} },
      { at: T0 + 2 * H, values: { allow: 10 } },
    ]);
    const baseline = Number(
      svg.querySelector(".chart-axis")!.getAttribute("y1"),
    );
    // The top edge: the first three vertices; the middle one is on the baseline.
    const top = vertices(allow).slice(0, 3);
    expect(top[1]![1]).toBe(baseline);
    expect(top[0]![1]).toBeLessThan(baseline);
    expect(top[2]![1]).toBeLessThan(baseline);
  });

  it("draws many buckets, one vertex per bucket on each edge", () => {
    const points = Array.from({ length: 25 }, (_, index) => ({
      at: T0 + index * H,
      values: { allow: index % 3 },
    }));
    const { allow } = stacked(points);
    expect(vertices(allow)).toHaveLength(50);
    expect(area(allow)).toBeGreaterThan(0);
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
  it("one busy hour in a 24-hour range: every hour drawn and listed, the busy one a spike (#933)", async () => {
    renderApp();
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const svg = within(chart).getByRole("img").querySelector("svg")!;
    const allow = svg
      .querySelector(".chart-tone-allow")!
      .getAttribute("points");
    expect(area(allow)).toBeGreaterThan(0);
    // One vertex a bucket on each edge: the range's 24 or 25 touched hours.
    const buckets = vertices(allow).length / 2;
    expect(buckets === 24 || buckets === 25).toBe(true);
    expect(chart.textContent).toContain("15 requests: 12 allowed");
    expect(chart.textContent).toContain(`The busiest hour of ${buckets}:`);
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(buckets);
    const busy = rows.filter((row) => row[1] !== "0");
    expect(busy).toHaveLength(1);
    expect(busy[0]!.slice(1, 6)).toEqual(["12", "0", "0", "0", "3"]);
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

  it("many hours: one row and one vertex each", async () => {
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
    const buckets =
      vertices(svg.querySelector(".chart-tone-allow")!.getAttribute("points"))
        .length / 2;
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(buckets);
    expect(rows.filter((row) => row[1] !== "0")).toHaveLength(20);
  });

  it("a range one bucket wide draws its one bucket as a band", async () => {
    renderApp({
      path: `/?range=${T0}-${T0 + 60_000}`,
      routes: analyticsRoutes({
        series: { requests: [{ at: T0, dims: { action: "allow" }, value: 4 }] },
      }),
    });
    const chart = await page().findByTestId("traffic-chart", {}, LOADED);
    const svg = within(chart).getByRole("img").querySelector("svg")!;
    const allow = svg
      .querySelector(".chart-tone-allow")!
      .getAttribute("points");
    expect(area(allow)).toBeGreaterThan(0);
    expect(distinctX(allow)).toBe(2);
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
  it("a rule's trend over one busy hour is a line over every hour of the range", async () => {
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
    const line = (
      await within(panel).findByRole(
        "img",
        { name: "rule:a: hits over the range" },
        LOADED,
      )
    )
      .querySelector(".sparkline-primary")!
      .getAttribute("points");
    const count = vertices(line).length;
    expect(count === 24 || count === 25).toBe(true);
    expect(distinctX(line)).toBe(count);
  });

  it("an offender's refusals by hour, one busy hour, over every hour of the range", async () => {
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
    const read = () =>
      vertices(
        spark.querySelector(".sparkline-primary")!.getAttribute("points"),
      );
    await waitFor(() => expect(read().length).toBeGreaterThan(1), LOADED);
    const count = read().length;
    expect(count === 24 || count === 25).toBe(true);
    // One peak: the busy hour at the top, every other on the baseline.
    const ys = read().map(([, y]) => y);
    expect(ys.filter((y) => y === Math.min(...ys))).toHaveLength(1);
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
    const made = [...strips[0]!.querySelectorAll("rect")];
    expect(made.length === 24 || made.length === 25).toBe(true);
    expect(
      made.filter((cell) => !cell.classList.contains("heat-0")),
    ).toHaveLength(1);
    const rows = await tableRows(chart);
    expect(rows).toHaveLength(made.length);
    expect(rows.filter((row) => row[1] !== "0")).toEqual([
      [rows.find((row) => row[1] !== "0")![0]!, "2", "1"],
    ]);
  });
});
