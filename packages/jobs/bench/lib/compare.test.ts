import type { Baseline } from "./compare";
import type { Measurement } from "./types";
import { describe, expect, test } from "bun:test";
import { compare, confirmRegressions, RECHECKS } from "./compare";

/**
 * The decision `--compare` makes, on fake measurements: a row that moved is
 * re-measured before it fails, and fails only when every measurement agrees.
 */

const OURS: ReadonlySet<string> = new Set(["bun-jobs-redis"]);

const baseline: Baseline = {
  recordedAt: "2026-12-26T00:00:00.000Z",
  bun: "1.5.0",
  platform: "linux-x64",
  jobs: 5000,
  entries: {
    "payload/redis": {
      scenario: "payload",
      backend: "redis",
      ours: 16_000,
      higherIsBetter: true,
      rival: { contender: "bullmq", value: 12_000 },
    },
    "roundtrip/redis": {
      scenario: "roundtrip",
      backend: "redis",
      ours: 0.2,
      higherIsBetter: false,
      rival: { contender: "bullmq", value: 0.4 },
    },
  },
};

/** One row's measurements: ours and BullMQ's throughput, in jobs per second. */
function payload(ours: number | null, rival: number | null): Measurement[] {
  const row = (contender: string, value: number | null): Measurement => ({
    contender,
    scenario: "payload",
    backend: "redis",
    count: 5000,
    elapsedMs: 300,
    ...(value === null ? { failed: "lost a job" } : { opsPerSec: value }),
  });
  return [row("bun-jobs-redis", ours), row("bullmq", rival)];
}

/** The round-trip row, held where the baseline put it. */
function roundtrip(): Measurement[] {
  const row = (contender: string, p50: number): Measurement => ({
    contender,
    scenario: "roundtrip",
    backend: "redis",
    count: 200,
    elapsedMs: 100,
    latency: { p50, p90: p50, p99: p50, max: p50, mean: p50 },
  });
  return [row("bun-jobs-redis", 0.21), row("bullmq", 0.41)];
}

/** Runs the decision with a scripted sequence of re-measurements. */
async function decide(
  first: Measurement[],
  again: Measurement[][],
  rechecks?: number,
) {
  const asked: string[][] = [];
  const lines: string[] = [];
  const regressions = await confirmRegressions({
    baseline,
    results: first,
    ours: OURS,
    rechecks,
    log: (line) => lines.push(line),
    remeasure: async (rows) => {
      asked.push([...rows]);
      const next = again[asked.length - 1];
      if (!next) throw new Error(`re-measured ${asked.length} times`);
      return next;
    },
  });
  return { regressions, asked, lines };
}

describe("confirmRegressions", () => {
  test("a one-off dip is re-measured once and passes", async () => {
    const first = [...payload(4_000, 3_500), ...roundtrip()];
    const { regressions, asked, lines } = await decide(first, [
      payload(15_800, 12_100),
    ]);

    expect(regressions).toEqual([]);
    // Only the row that moved, and only until one measurement holds.
    expect(asked).toEqual([["payload/redis"]]);
    expect(lines.join("\n")).toContain("15,800/s");
    expect(lines.join("\n")).toContain("cleared");
  });

  test("a steady drop is re-measured twice and fails", async () => {
    const first = [...payload(8_000, 12_500), ...roundtrip()];
    const { regressions, asked } = await decide(first, [
      payload(8_100, 12_400),
      payload(7_900, 12_600),
    ]);

    expect(asked).toHaveLength(RECHECKS);
    expect(regressions.map((r) => r.kind).sort()).toEqual([
      "overtaken",
      "slower",
    ]);
    const slower = regressions.find((r) => r.kind === "slower");
    // Every figure is in the report, the first run's and each re-measurement's.
    expect(slower?.now).toContain("8,000/s");
    expect(slower?.now).toContain("8,100/s");
    expect(slower?.now).toContain("7,900/s");
  });

  test("an overtake confirmed by both re-measurements fails", async () => {
    // 13,000 is within the 35% tolerance, so only the lead is lost.
    const first = [...payload(13_000, 13_500), ...roundtrip()];
    const { regressions, asked } = await decide(first, [
      payload(13_100, 13_600),
      payload(12_900, 13_400),
    ]);

    expect(asked).toEqual([["payload/redis"], ["payload/redis"]]);
    expect(regressions).toHaveLength(1);
    expect(regressions[0]).toMatchObject({
      key: "payload/redis",
      kind: "overtaken",
    });
  });

  test("an overtake that one re-measurement contradicts passes", async () => {
    const first = [...payload(13_000, 13_500), ...roundtrip()];
    const { regressions, asked } = await decide(first, [
      payload(13_100, 13_600),
      payload(14_000, 12_500),
    ]);

    expect(asked).toHaveLength(2);
    expect(regressions).toEqual([]);
  });

  test("each pass is judged on its own, not one pass's best against another's", async () => {
    // Best of each across passes would be ours 14,500 against BullMQ 15,000,
    // still overtaken; the second pass, judged on its own, holds the lead.
    const first = [...payload(13_000, 15_000), ...roundtrip()];
    const { regressions } = await decide(first, [
      payload(12_000, 13_000),
      payload(14_500, 14_000),
    ]);

    expect(regressions).toEqual([]);
  });

  test("a re-run that loses the rival cannot clear an overtake", async () => {
    const first = [...payload(13_000, 13_500), ...roundtrip()];
    const { regressions } = await decide(first, [
      payload(13_100, null),
      payload(12_900, null),
    ]);

    expect(regressions.map((r) => r.kind)).toEqual(["overtaken"]);
  });

  test("a figure of ours that failed is never re-measured away", async () => {
    const first = [...payload(null, 12_000), ...roundtrip()];
    const { regressions, asked } = await decide(first, []);

    expect(asked).toEqual([]);
    expect(regressions.map((r) => r.kind)).toEqual(["missing"]);
  });

  test("latency rows move the other way", async () => {
    const slow = roundtrip().map((m) => ({
      ...m,
      latency: m.latency && {
        ...m.latency,
        p50: m.contender === "bullmq" ? 0.41 : 0.5,
      },
    }));
    const { regressions, asked } = await decide(slow, [roundtrip()]);

    expect(asked).toEqual([["roundtrip/redis"]]);
    expect(regressions).toEqual([]);
  });

  test("nothing moved, nothing re-measured", async () => {
    const { regressions, asked } = await decide(
      [...payload(16_200, 12_000), ...roundtrip()],
      [],
    );

    expect(asked).toEqual([]);
    expect(regressions).toEqual([]);
  });

  describe("negative controls", () => {
    test("without the re-measurement, the one-off dip fails", async () => {
      const first = [...payload(4_000, 3_500), ...roundtrip()];
      const { regressions, asked } = await decide(
        first,
        [payload(15_800, 12_100)],
        0,
      );

      expect(asked).toEqual([]);
      expect(regressions.map((r) => r.kind)).toEqual(["slower"]);
      // The same as the single-sample comparison the guard made before.
      expect(regressions.map((r) => r.key)).toEqual(
        compare(baseline, first, OURS).map((r) => r.key),
      );
    });

    test("a steady drop the re-measurements agree with is not cleared by them", async () => {
      const first = [...payload(8_000, 7_000), ...roundtrip()];
      const { regressions } = await decide(first, [
        payload(8_000, 7_000),
        payload(8_000, 7_000),
      ]);

      expect(regressions.map((r) => r.kind)).toEqual(["slower"]);
    });
  });
});
