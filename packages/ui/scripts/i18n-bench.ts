/**
 * One measurement of the message layer's cost in a render: the text of a
 * page of the jobs UI's busiest table (the jobs list, its rows' state,
 * attempts, queue and age), formatted by the kit's translator and by
 * intl-messageformat with each message's formatter cached, in the same
 * process, alternating, after a warm-up.
 *
 * A speed comparison: it runs only with the maintainer's yes, through the
 * heavy-run wrapper, e.g.
 *
 *   HEAVY_TICKET=<session>-i18n-bench /tmp/claude-1000/bunnery-heavy-run.sh \
 *     nice -n 10 timeout 600 bun scripts/i18n-bench.ts > <log> 2>&1
 *
 * `--rows N` (default 50, a page), `--rounds N` (default 2000 pages),
 * `--locale <tag>` (default `en`; `ar` adds the isolation marks).
 */
import process from "node:process";
import { IntlMessageFormat } from "intl-messageformat";
import { createTranslator } from "../lib/kit/browser/i18n/translate";

/** A command-line number, or its default. */
function option(name: string, fallback: number): number {
  const at = process.argv.indexOf(`--${name}`);
  const value = at === -1 ? Number.NaN : Number(process.argv[at + 1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const ROWS = option("rows", 50);
const ROUNDS = option("rounds", 2000);
const at = process.argv.indexOf("--locale");
const LOCALE = at === -1 ? "en" : (process.argv[at + 1] ?? "en");

/** The messages a row of the jobs list shows. */
const MESSAGES = {
  state:
    "{state, select, waiting {Waiting} active {Running} failed {Failed} completed {Done} other {Unknown}}",
  attempts:
    "{count, plural, =0 {Not tried} one {# attempt} other {# attempts}} of {max, number}",
  queue: "In {queue}",
  added: "Added {at, date, medium} at {at, time, short}",
} as const;

/** The rows' values: varied, so plural and select take every branch. */
const STATES = ["waiting", "active", "failed", "completed"] as const;
const rows = Array.from({ length: ROWS }, (_, i) => ({
  state: STATES[i % STATES.length]!,
  count: i % 7,
  max: 5 + (i % 3),
  queue: `queue-${i % 9}`,
  at: Date.UTC(2026, 11, 24, 12) - i * 3_600_000,
}));

const translator = createTranslator({ locale: LOCALE });
const formats = Object.fromEntries(
  Object.entries(MESSAGES).map(([key, message]) => [
    key,
    new IntlMessageFormat(message, LOCALE),
  ]),
) as Record<keyof typeof MESSAGES, IntlMessageFormat>;

/** One page's text by the kit's translator. */
function pageOurs(): number {
  let length = 0;
  for (const row of rows) {
    for (const key of Object.keys(MESSAGES) as (keyof typeof MESSAGES)[]) {
      length += translator.text(`jobs.list.${key}`, MESSAGES[key], row).length;
    }
  }
  return length;
}

/** One page's text by intl-messageformat. */
function pageTheirs(): number {
  let length = 0;
  for (const row of rows) {
    for (const key of Object.keys(MESSAGES) as (keyof typeof MESSAGES)[]) {
      length += String(formats[key].format(row)).length;
    }
  }
  return length;
}

/** Runs `page` `rounds` times; nanoseconds per message. */
function time(page: () => number, rounds: number): number {
  let sink = 0;
  const start = Bun.nanoseconds();
  for (let i = 0; i < rounds; i++) sink += page();
  const elapsed = Bun.nanoseconds() - start;
  if (sink === 0) throw new Error("nothing was formatted");
  return elapsed / (rounds * rows.length * Object.keys(MESSAGES).length);
}

if (import.meta.main) {
  // Warm-up: parse every message, build every Intl object, let the JIT settle.
  time(pageOurs, 200);
  time(pageTheirs, 200);
  const ours: number[] = [];
  const theirs: number[] = [];
  for (let block = 0; block < 10; block++) {
    ours.push(time(pageOurs, ROUNDS / 10));
    theirs.push(time(pageTheirs, ROUNDS / 10));
  }
  const median = (values: number[]) =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
  process.stdout.write(
    `${JSON.stringify(
      {
        bun: Bun.revision,
        locale: LOCALE,
        rows: ROWS,
        rounds: ROUNDS,
        nsPerMessage: { kit: median(ours), intlMessageFormat: median(theirs) },
        perPageMs: {
          kit: (median(ours) * ROWS * 4) / 1e6,
          intlMessageFormat: (median(theirs) * ROWS * 4) / 1e6,
        },
      },
      null,
      2,
    )}\n`,
  );
}
