/**
 * The home page's speed section: what was measured, the losses beside the
 * wins, and how to run it again.
 *
 * The figures come from the repository's `benchmarks/` (`wrk.ts` and
 * `coldstart.ts`), whose full tables are `benchmarks/results/aot-frameworks.md`.
 * Change a figure here only with a new run there, and keep the method, the
 * machine and the versions with it.
 */

/** One framework's figure in one scenario. */
export interface Measurement {
  /** The framework, or the way it ran, as a reader knows it: `bunnery`, `Hono`, `compiled`; `backticks` set a command as code. */
  name: string;
  /** The figure, in its scenario's `unit`. */
  value: number;
  /** Marks bunnery's own row, which the chart draws in the accent colour. */
  ours?: boolean;
}

/** One thing that was measured, such as "a route with a parameter". */
export interface Scenario {
  /** What the request did, or what was timed, in a few words. */
  name: string;
  /** What `value` counts, such as "requests per second". */
  unit: string;
  /** Whether a bigger figure is better (requests per second) or worse (milliseconds). */
  higherIsBetter: boolean;
  results: Measurement[];
}

/** A set of charts under one subheading. */
export interface ScenarioGroup {
  /** The group's subheading. */
  heading: string;
  /** One or two sentences before its charts: what they compare. */
  intro: string;
  scenarios: Scenario[];
}

/** Everything the home page's speed section shows. */
export interface PerformanceResults {
  /** The section's heading. */
  heading: string;
  /** One or two sentences before the charts: what was measured, and why. `Backticks` set code, here and in the other texts. */
  intro: string;
  groups: ScenarioGroup[];
  /** Where bunnery is slower, and what did not help: shown as a list after the charts. */
  limits: string[];
  /** How it was measured: the machine, Bun's version, the tool and its settings. */
  method: string;
  /** Where the benchmark's code is, so a reader can run it. */
  source?: string;
  /** When it was measured, `YYYY-MM-DD`. */
  measured: string;
}

const RPS = "requests per second";

/** The speed section's numbers, from the run of 2026-12-09. */
export const PERFORMANCE: PerformanceResults | undefined = {
  heading: "How fast it answers",
  intro:
    "bunnery, Hono and Elysia served the same routes on the same machine, one after another. Where bunnery is slower, the charts and the list below say so.",
  groups: [
    {
      heading: "On Bun, against Hono and Elysia",
      intro:
        "Each app started with `bun app.ts`. Each figure is the best of five rounds.",
      scenarios: [
        {
          name: "A route with a parameter, among 1,000 routes",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "bunnery", value: 124_562, ours: true },
            { name: "Hono", value: 76_876 },
            { name: "Elysia", value: 89_501 },
          ],
        },
        {
          name: "A route behind three middleware",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "bunnery", value: 119_083, ours: true },
            { name: "Hono", value: 100_675 },
            { name: "Elysia", value: 84_099 },
          ],
        },
        {
          name: "A body and a query checked against a schema",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "bunnery", value: 66_509, ours: true },
            { name: "Hono", value: 57_895 },
            { name: "Elysia", value: 38_211 },
          ],
        },
        {
          name: "A route with no parameter",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "bunnery", value: 128_744, ours: true },
            { name: "Hono", value: 138_557 },
            { name: "Elysia", value: 112_218 },
          ],
        },
        {
          name: "A JSON body read and answered",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "bunnery", value: 84_383, ours: true },
            { name: "Hono", value: 86_363 },
            { name: "Elysia", value: 89_609 },
          ],
        },
      ],
    },
    {
      heading: "Compiled to one executable",
      intro:
        "The same bunnery app built with `bun build --compile --aot`, which it needs no extra setup for, against the app run with `bun app.ts`.",
      scenarios: [
        {
          name: "Time from start to the first answer",
          unit: "milliseconds",
          higherIsBetter: false,
          results: [
            { name: "compiled", value: 21, ours: true },
            { name: "bun app.ts", value: 717 },
          ],
        },
        {
          name: "Memory at its peak under load",
          unit: "MB",
          higherIsBetter: false,
          results: [
            { name: "compiled", value: 48, ours: true },
            { name: "bun app.ts", value: 84 },
          ],
        },
        {
          name: "A route with a parameter, once warm",
          unit: RPS,
          higherIsBetter: true,
          results: [
            { name: "compiled", value: 111_566, ours: true },
            { name: "bun app.ts", value: 124_562 },
          ],
        },
      ],
    },
  ],
  limits: [
    "Once warm, the compiled app answers 10% to 25% fewer requests per second than `bun app.ts`, depending on the route. Bun's JIT tunes the code to what it sees running; a compiled build is fixed when it is built.",
    "Running `bun --aot app.ts` gives the same speed as `bun app.ts`, and the app takes about 7 seconds to start because Bun checks the whole program first. It checks the program; it does not make it faster.",
    "Hono answers a route with no parameter 7% to 13% faster. Hono and Elysia both answer a plain JSON body faster: 2% to 6% on Bun, 14% to 20% compiled.",
    "Building with an order file (`--aot-order`) made no difference that could be measured.",
  ],
  method:
    "One machine: an Intel Core i9-11900H with 16 threads, Linux x86_64, Bun 1.4.6-canary.1+b05d24ecf, Hono 5.0.0, Elysia 1.4.32 and zod 4.6.7. Each server ran on one core, as a fresh process for every figure, with `wrk` on the other cores (2 threads, 64 connections, 2 seconds of warm-up, then 5 seconds measured). Start-up is the median of ten fresh starts, and memory the median of five rounds.",
  source: "https://github.com/bunnery/bunnery/tree/develop/benchmarks",
  measured: "2026-12-09",
};

/**
 * The heading of the home page's part that the speed section follows
 * (`content/index.mdx`). The build fails while results are set and the
 * heading is gone, so the section cannot vanish silently.
 */
export const PERFORMANCE_AFTER = "keep-your-schema-library";
