/**
 * The timing loop every pattern variant shares. A variant is its own program
 * (so `bun check --aot --explain` and `bun build --compile --aot` see one
 * pattern at a time, with no other variant's shapes in the program), and calls
 * `measure` once with its operation.
 *
 * It runs `one(i)` in batches of 1,000 for a warm-up, then five timed windows,
 * and prints one line: `ops/s <median> best <best> sink <checksum>`. The
 * checksum lets the runner check that every variant of a pattern, in every
 * mode, computed the same thing.
 */
import process from "node:process";

/** Milliseconds of warm-up before the timed windows. */
const WARMUP_MS = Number(process.env.AOT_PATTERNS_WARMUP_MS ?? 800);
/** Milliseconds per timed window. */
const WINDOW_MS = Number(process.env.AOT_PATTERNS_WINDOW_MS ?? 300);
/** Timed windows per run. */
const WINDOWS = 5;
/** Operations per batch, between two clock reads. */
const BATCH = 1000;

/** Runs `one` for `ms` milliseconds and returns operations per second and the checksum. */
function window(one: (i: number) => number, ms: number): [number, number] {
  let sink = 0;
  let ops = 0;
  const started = performance.now();
  const end = started + ms;
  let now = started;
  while (now < end) {
    for (let i = 0; i < BATCH; i++) {
      sink = (sink + one(i)) % 1_000_000_007;
    }
    ops += BATCH;
    now = performance.now();
  }
  return [ops / ((now - started) / 1000), sink];
}

/**
 * Times `one` and prints the result line. `check` is a fixed number of calls
 * whose checksum is printed, the same in every variant and mode.
 */
export function measure(one: (i: number) => number, check = 10_000): void {
  let sink = 0;
  for (let i = 0; i < check; i++) {
    sink = (sink + one(i)) % 1_000_000_007;
  }
  window(one, WARMUP_MS);
  const rates: number[] = [];
  for (let w = 0; w < WINDOWS; w++) {
    rates.push(window(one, WINDOW_MS)[0]);
  }
  rates.sort((a, b) => a - b);
  console.log(
    `ops/s ${Math.round(rates[2] ?? 0)} best ${Math.round(rates[WINDOWS - 1] ?? 0)} sink ${sink}`,
  );
}

/**
 * Times an asynchronous `one`: each call is awaited in turn. Prints the same
 * line as `measure`.
 */
export async function measureAsync(
  one: (i: number) => Promise<number>,
  check = 2_000,
): Promise<void> {
  let sink = 0;
  for (let i = 0; i < check; i++) {
    sink = (sink + (await one(i))) % 1_000_000_007;
  }
  const run = async (ms: number): Promise<number> => {
    let ops = 0;
    const started = performance.now();
    const end = started + ms;
    let now = started;
    while (now < end) {
      for (let i = 0; i < BATCH; i++) {
        await one(i);
      }
      ops += BATCH;
      now = performance.now();
    }
    return ops / ((now - started) / 1000);
  };
  await run(WARMUP_MS);
  const rates: number[] = [];
  for (let w = 0; w < WINDOWS; w++) {
    rates.push(await run(WINDOW_MS));
  }
  rates.sort((a, b) => a - b);
  console.log(
    `ops/s ${Math.round(rates[2] ?? 0)} best ${Math.round(rates[WINDOWS - 1] ?? 0)} sink ${sink}`,
  );
}
