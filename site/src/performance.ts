/**
 * The home page's speed section.
 *
 * TODO(performance): empty on purpose. The numbers come from a separate
 * benchmark of @bunnery/common built with `bun --aot`, against Elysia and
 * Hono, which the maintainer hands over when it is done. Until `PERFORMANCE`
 * is set, the home page shows no speed section and the site makes no claim
 * about speed anywhere. When the numbers arrive, fill in a
 * {@link PerformanceResults}: the method, the machine and the versions go in
 * with them, so a reader can run the same benchmark.
 */

/** One framework's figure in one scenario. */
export interface Measurement {
  /** The framework as a reader knows it: `bunnery`, `Elysia`, `Hono`. */
  name: string;
  /** The figure, in the results' `unit`. */
  value: number;
  /** Marks bunnery's own row, which the chart draws in the accent colour. */
  ours?: boolean;
}

/** One thing that was measured, such as "JSON response" or "validated body". */
export interface Scenario {
  /** What the request did, in a few words. */
  name: string;
  results: Measurement[];
}

/** Everything the home page's speed section shows. */
export interface PerformanceResults {
  /** The section's heading. */
  heading: string;
  /** One or two sentences before the chart: what was measured, and why. */
  intro: string;
  /** What `value` counts, such as "requests per second". */
  unit: string;
  /** Whether a bigger figure is better (requests per second) or worse (milliseconds). */
  higherIsBetter: boolean;
  scenarios: Scenario[];
  /** How it was measured: the machine, Bun's version, the tool and its settings. */
  method: string;
  /** Where the benchmark's code is, so a reader can run it. */
  source?: string;
  /** When it was measured, `YYYY-MM-DD`. */
  measured: string;
}

/** The speed section's numbers. `undefined` until real ones arrive: see the TODO above. */
export const PERFORMANCE: PerformanceResults | undefined = undefined;

/**
 * The heading of the home page's part that the speed section follows
 * (`content/index.mdx`). The build fails while results are set and the
 * heading is gone, so the section cannot vanish silently.
 */
export const PERFORMANCE_AFTER = "keep-your-schema-library";
