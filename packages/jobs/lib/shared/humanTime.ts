import { parseDuration } from "@bunnery/common";
import { ConfigError } from "./errors";

/**
 * Saying *when* in the words people use for it.
 *
 * `every("2 days")` and `on("2nd december 2026")` are how a schedule reads
 * aloud, and a scheduling API that only takes milliseconds makes every caller
 * write the arithmetic — `2 * 24 * 60 * 60 * 1000` — which is both noise and a
 * place to be wrong by a factor of sixty.
 *
 * The two halves are split on purpose, because their costs differ. A *duration*
 * is a small, closed grammar, parsed by @bunnery/common with no dependency: nothing
 * about "90 seconds" needs a library. A *date* is not — "2nd december 2026",
 * "next friday", "tomorrow at 9" is natural language, and doing it properly is
 * what `chrono-node` exists for.
 *
 * So `chrono-node` is an **optional peer**: a caller who only ever says
 * "2 days" never installs it, and one who wants "next friday" is told plainly
 * what to add. The package ships raw `.ts`, so a hard dependency would land in
 * every consumer's tree for a feature most will not use.
 */

/**
 * Reads a duration like `"2 days"`, `"90s"` or `"1h 30m"` as milliseconds:
 * @bunnery/common's `parseDuration`, whose grammar was copied from this file and
 * is the same, unit for unit (a month 30.4375 days, a year 365.25; one or
 * more `<number><unit>` pairs; anything else left over is not a duration).
 *
 * It returns `null` rather than throwing when the string is not a duration
 * at all, because the callers that use this also accept cron expressions and
 * need to tell the two apart — `"0 0 * * *"` is not a failed duration, it is
 * a different thing. Anything that has to land on a particular date is a
 * date, and goes through `parseWhen` instead.
 */
export { parseDuration };

/** Whether a string looks like a cron expression rather than a duration. */
export function looksLikeCron(input: string): boolean {
  const fields = input.trim().split(/\s+/);

  // Five fields, or six when seconds are included. Every field of a cron
  // expression contains only these characters, which no duration does.
  return (
    (fields.length === 5 || fields.length === 6) &&
    fields.every((field) => /^[\d*/,\-?LW#]+$/.test(field))
  );
}

/**
 * Reads an instant: a `Date`, epoch milliseconds, or words.
 *
 * Words go through `parser` when one is given, and otherwise through
 * `chrono-node`, which is an optional peer — so this says what to install, or
 * what to pass instead, rather than failing obscurely, and a caller who never
 * writes a phrase never needs either.
 *
 * A bare duration is read as "from now", because `"in 20 minutes"` and
 * `"20 minutes"` plainly mean the same thing and only one of them reads well
 * at a call site.
 */
export function parseWhen(
  when: Date | number | string,
  what: string,
  now = Date.now(),
  parser?: DateParser,
): number {
  if (when instanceof Date) {
    const ms = when.getTime();

    if (!Number.isFinite(ms)) {
      throw new ConfigError(`${what} is not a valid date`, { when });
    }

    return ms;
  }

  if (typeof when === "number") {
    if (!Number.isFinite(when)) {
      throw new ConfigError(`${what} is not a valid timestamp`, { when });
    }

    return when;
  }

  const duration = parseDuration(when.replace(/^in\s+/i, ""));

  if (duration !== null) {
    return now + duration;
  }

  const parsed = readDate(dateParserFor(parser, what, when), when, now, what);

  if (!parsed) {
    throw new ConfigError(`${what} could not be understood as a date`, {
      when,
    });
  }

  return parsed.getTime();
}

/** What a recurring phrase says: how often, and over what window. */
export interface Recurrence {
  /** The interval between occurrences, in milliseconds. */
  every: number;
  /** When the series begins, when the phrase named a moment. */
  startAt?: number;
  /** When the series ends, when the phrase named one. */
  endAt?: number;
}

/** One week, which is what "every monday" repeats on. */
const WEEK_MS = 604_800_000;

/** Words that join a recurring phrase together and carry no meaning of their own. */
const FILLER = new Set([
  "every",
  "each",
  "starting",
  "start",
  "starts",
  "from",
  "beginning",
  "begins",
  "commencing",
  "on",
  "until",
  "till",
  "til",
  "through",
  "thru",
  "to",
  "between",
  "and",
  "ending",
  "ends",
  "end",
  "after",
  "at",
  "the",
  "of",
  "then",
]);

/** A unit named on its own — "every day" — which means one of it. */
const UNIT_WORDS: [RegExp, number][] = [
  [/^(?:secs?|seconds?)$/i, 1_000],
  [/^(?:mins?|minutes?)$/i, 60_000],
  [/^(?:hrs?|hours?)$/i, 3_600_000],
  [/^days?$/i, 86_400_000],
  [/^(?:wks?|weeks?)$/i, WEEK_MS],
  [/^fortnights?$/i, 2 * WEEK_MS],
  [/^months?$/i, 2_629_800_000],
  [/^(?:yrs?|years?)$/i, 31_557_600_000],
];

/** Adverbs that are an interval by themselves. */
const ADVERBS: Record<string, number> = {
  hourly: 3_600_000,
  daily: 86_400_000,
  nightly: 86_400_000,
  weekly: WEEK_MS,
  fortnightly: 2 * WEEK_MS,
  monthly: 2_629_800_000,
  quarterly: 7_889_400_000,
  yearly: 31_557_600_000,
  annually: 31_557_600_000,
};

/** One weekday's name, short or long, in a pattern. */
const DAY_NAME =
  "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?";

/** A time of day in a phrase: "9", "9am", "8:30", "6:05 p.m.", "17:00", "noon", "midnight". */
const TIME_TEXT =
  "(?:\\d{1,2}(?::\\d{2})?\\s*(?:[ap]\\.?m\\.?)?|noon|midday|midnight)";

/**
 * A weekday, which chrono reads as a date but means "weekly": alone
 * ("monday", which chrono puts at noon) or with a time ("monday at 9am",
 * "friday 17:00"). Not with a date ("monday 1st december"), and not as one
 * end of a range ("monday to friday"), which stay dates.
 */
const WEEKDAY = new RegExp(
  `^(?:on\\s+)?${DAY_NAME}(?:(?:\\s*,\\s*|\\s+)(?:at\\s+)?${TIME_TEXT})?$`,
  "i",
);

/**
 * Whether a date chrono found means "weekly from here": a weekday, alone or
 * with a time; or a range from one to a date ("sunday at noon until 31
 * dec"), a window. A range between two weekdays ("monday to friday") is a
 * stretch of days, not a recurrence, and stays refused.
 */
function weeklyFrom(result: DateParseResult): boolean {
  const text = result.text.trim();

  if (!result.end) {
    return WEEKDAY.test(text);
  }

  const [head, tail] = text.split(/\s+(?:until|till|to|through|thru|-)\s+/i, 2);
  return (
    head !== undefined &&
    tail !== undefined &&
    WEEKDAY.test(head) &&
    !WEEKDAY.test(tail)
  );
}

/** Each weekday's number in cron's day-of-week field, by its first three letters. */
const CRON_DAY: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/**
 * A set of days that is not an interval: "weekday(s)", "weekend(s)", or two
 * or more weekdays joined by commas, "&" or "and" — with what follows.
 */
const DAY_SET = new RegExp(
  `^(?:(?:every|each)\\s+)?(?:on\\s+)?(weekdays?|weekends?|${DAY_NAME}(?:\\s*(?:,\\s*and|,|&|and)\\s*${DAY_NAME})+)(?![a-z])\\s*(\\S.*)?$`,
  "i",
);

/** A time of day: "9", "9am", "8:30", "8:30 pm", "17:00", "noon", "midnight". */
const TIME_OF_DAY =
  /^(?:at\s+)?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?|(noon|midday|midnight))$/i;

/**
 * Reads a set of days with a time — "every weekday at 8:30", "every weekend
 * at 10am", "every monday and thursday at 9" — as the cron expression that
 * says it (`"30 8 * * 1-5"`), or `null` for any other phrase. Monday to
 * Friday is not a fixed number of milliseconds, so these are cron; a single
 * weekday ("every monday at 9am") is weekly, and is `readRecurrence`'s.
 *
 * A set with no time, a time it cannot read, or anything else after it
 * (a start, an end) is refused, naming the cron expression to use instead.
 */
export function readDaySet(input: string, what: string): string | null {
  const match = DAY_SET.exec(input.trim());

  if (match === null) {
    return null;
  }

  // DAY_SET always captures the days; the rest is optional.
  const days = match[1]!;
  const rest = match[2] ?? "";
  const lower = days.toLowerCase();
  const field = lower.startsWith("weekday")
    ? "1-5"
    : lower.startsWith("weekend")
      ? "0,6"
      : [
          ...new Set(
            days
              .split(/\s*(?:,\s*and|,|&|and)\s*/i)
              .map((day) => CRON_DAY[day.slice(0, 3).toLowerCase()]!),
          ),
        ]
          .sort((a, b) => a - b)
          .join(",");
  const time = TIME_OF_DAY.exec(rest.trim());
  const at = time === null ? null : timeOfDay(time);

  if (at === null) {
    const example = `0 9 * * ${field}`;
    throw new ConfigError(
      rest.trim() === ""
        ? `${what} needs a time with "${input}" — say "every ${days} at 9am", or use cron: "${example}"`
        : `${what} could not read "${rest.trim()}" in "${input}" as a time of day — say "every ${days} at 9am", or use cron: "${example}" (with startAt and endAt for a window)`,
      { input },
    );
  }

  return `${at.minute} ${at.hour} * * ${field}`;
}

/** The hour and minute a {@link TIME_OF_DAY} match names, or `null` when they are out of range. */
function timeOfDay(
  match: RegExpExecArray,
): { hour: number; minute: number } | null {
  const [, hourText, minuteText, meridiem, word] = match;

  if (word !== undefined) {
    return { hour: word.toLowerCase() === "midnight" ? 0 : 12, minute: 0 };
  }

  let hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);

  if (minute > 59) {
    return null;
  }

  if (meridiem !== undefined) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    const pm = meridiem.toLowerCase().startsWith("p");
    hour = (hour % 12) + (pm ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }

  return { hour, minute };
}

/** A phrase split into words, ignoring commas. */
function words(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/**
 * An interval made from words alone, or `null`.
 *
 * Every meaningful word has to be part of it: "2 days", "day", "other day",
 * "weekly". Anything left over means the words are saying something else too,
 * and a guess would be worse than handing the phrase on.
 */
function intervalFromWords(phrase: string[]): number | null {
  const meaningful = phrase.filter((word) => !FILLER.has(word.toLowerCase()));

  if (meaningful.length === 0) {
    return null;
  }

  const duration = parseDuration(meaningful.join(" "));

  if (duration !== null) {
    return duration;
  }

  const [first, second] = meaningful;
  const unitOf = (word: string) =>
    UNIT_WORDS.find(([pattern]) => pattern.test(word))?.[1];

  if (meaningful.length === 1) {
    return ADVERBS[first.toLowerCase()] ?? unitOf(first) ?? null;
  }

  if (meaningful.length === 2 && first.toLowerCase() === "other") {
    const unit = unitOf(second);
    return unit === undefined ? null : unit * 2;
  }

  return null;
}

/**
 * Reads a recurring phrase: how often, and when it starts and stops.
 *
 * ```text
 * "every 2 days"                                  every 2 days
 * "every other day", "daily", "weekly"            no parser needed
 * "every 2 weeks starting 1st december 2026"      interval + start
 * "every 2 days from 1 dec 2026 until 31 dec"     interval + start + end
 * "every 30 minutes between 1 jan and 2 jan"      interval + start + end
 * "every day at 9am"                              daily, from the next 9am
 * "every monday at 9am", "every friday 17:00"     weekly, from that moment
 * "every monday"                                  weekly, from the next monday at noon
 * ```
 *
 * A weekday with no time starts at **noon**: chrono's time for a day named
 * without one (another `DateParser` answers its own). Say the time to start
 * elsewhere: "every monday at 9am".
 *
 * A set of days is not an interval, so it is not read here: "every weekday
 * at 8:30", "every weekend at 10am" and "every monday and thursday at 9" are
 * cron expressions (`readDaySet`), which the callers try first.
 *
 * `chrono-node` cannot read recurrence — asked for "every 2 days", it answers
 * with the date two days from now. What it *is* good at is finding the dates in
 * a sentence and saying where they are. So the dates come from chrono, and the
 * interval is whatever is left once they are taken out, read here. A phrase
 * that is only an interval never loads chrono at all.
 *
 * **An interval is a fixed number of milliseconds**, so "every day at 9am" is
 * 9am only until the clocks change — after that it is 8am or 10am. For a wall
 * clock that has to hold across daylight saving, say it in cron with a time
 * zone: `every("0 9 * * *").tz("Europe/London")`.
 *
 * Synchronous, so a phrase that cannot be read fails where it was written.
 * Dates are read against `now`, which the builder supplies again when the job
 * is actually added: "starting tomorrow" means tomorrow from then.
 */
export function readRecurrence(
  input: string,
  what: string,
  now = Date.now(),
  parser?: DateParser,
): Recurrence {
  const body = input.trim().replace(/^(?:every|each)\s+/i, "");
  const plain = intervalFromWords(words(body));

  if (plain !== null) {
    return { every: plain };
  }

  const results = readResults(
    dateParserFor(parser, what, input),
    body,
    now,
    what,
  );

  let every: number | undefined;
  const moments: { start: number; end?: number; weekday: boolean }[] = [];

  for (const result of [...results].sort((a, b) => a.index - b.index)) {
    // chrono reads "2 days" as a date two days away; a bare duration among the
    // results is the interval, the first time one appears.
    const duration =
      every === undefined && !result.end
        ? parseDuration(result.text.replace(/^in\s+/i, ""))
        : null;

    if (duration !== null) {
      every = duration;
      continue;
    }

    moments.push({
      start: result.start.date().getTime(),
      end: result.end ? result.end.date().getTime() : undefined,
      weekday: weeklyFrom(result),
    });
  }

  // What chrono did not claim, taken out from the end so earlier positions
  // stay valid.
  let remainder = body;
  for (const result of [...results].sort((a, b) => b.index - a.index)) {
    remainder = `${remainder.slice(0, result.index)} ${remainder.slice(result.index + result.text.length)}`;
  }

  const leftover = words(remainder).filter(
    (word) => !FILLER.has(word.toLowerCase()),
  );

  if (leftover.length > 0) {
    const fromWords = every === undefined ? intervalFromWords(leftover) : null;

    if (fromWords === null) {
      throw new ConfigError(
        `${what} could not read "${input}" as an interval: "${leftover.join(" ")}" is not part of one`,
        { input },
      );
    }

    every = fromWords;
  }

  if (every === undefined && moments[0]?.weekday) {
    every = WEEK_MS;
  }

  if (every === undefined) {
    throw new ConfigError(
      `${what} could not find how often in "${input}" — say "every 2 days", "daily", or use cron`,
      { input },
    );
  }

  if (moments.length > 2) {
    throw new ConfigError(
      `${what} found more than a start and an end in "${input}"`,
      { input },
    );
  }

  const [first, second] = moments;
  const startAt = first?.start;
  const endAt = first?.end ?? second?.start;

  return {
    every,
    ...(startAt !== undefined ? { startAt } : {}),
    ...(endAt !== undefined ? { endAt } : {}),
  };
}

/* --- date parsers ------------------------------------------------------ */

/** The `chrono-node` versions this is written against. */
export const CHRONO_VERSION_RANGE = ">=2.7.0 <3";

/** One end of a date a parser found: the instant it names. */
export interface DateParseComponent {
  /** The instant, as a `Date`. */
  date: () => Date;
}

/** One date a parser found in a phrase, and where it found it. */
export interface DateParseResult {
  /** Where in the phrase the date's words start. */
  index: number;
  /**
   * The words the date was read from, exactly as they appear in the phrase —
   * `phrase.slice(index, index + text.length) === text`. Whatever the results
   * do not cover is what an interval is read from, so a result that misreports
   * its position misreads the interval.
   */
  text: string;
  /** The instant, or the start of a range. */
  start: DateParseComponent;
  /** The end of a range, when the words described one ("from … to …"). */
  end?: DateParseComponent | null;
}

/** How a parser is asked to read a phrase. */
export interface DateParseOptions {
  /** Read an ambiguous date as the next one rather than the last ("monday"). */
  forwardDate?: boolean;
}

/**
 * Reads dates out of words. `chrono-node` is one, and the default.
 *
 * ```ts
 * const payday: DateParser = {
 *   parse(text, reference) {
 *     const index = text.indexOf("payday");
 *     if (index < 0) return [];
 *     const date = nextPayday(reference);
 *     return [{ index, text: "payday", start: { date: () => date } }];
 *   },
 * };
 *
 * new BunJobs({ namespace, driver, dateParser: payday });
 * await jobs.run("salaries").on("payday").start();
 * await jobs.run("report").every("every 2 weeks from payday").start();
 * ```
 *
 * **Synchronous**, because a builder method reads its phrase where it was
 * written and fails there. Results are checked against this shape; one that
 * does not fit is reported as the parser's fault, naming what was wrong.
 */
export interface DateParser {
  /**
   * Every date in `text`, relative to `reference`, in any order; `[]` when
   * there are none.
   */
  parse: (
    text: string,
    reference: Date,
    options: DateParseOptions,
  ) => DateParseResult[];
  /**
   * The one date `text` names, or `null`.
   *
   * Optional: without it the first result of `parse` is used, which is what
   * chrono's own `parseDate` does.
   */
  parseDate?: (
    text: string,
    reference: Date,
    options: DateParseOptions,
  ) => Date | null;
}

/** The interface, as words, for an error to show someone writing one. */
const DATE_PARSER_SHAPE = `{
  parse(text: string, reference: Date, options: { forwardDate?: boolean }):
    { index: number; text: string; start: { date(): Date }; end?: { date(): Date } | null }[];
  parseDate?(text: string, reference: Date, options: { forwardDate?: boolean }): Date | null;
}`;

/**
 * Checks that something is a {@link DateParser}, and says what one is when it
 * is not.
 *
 * Called when a parser is configured, so a wrong one fails at construction
 * rather than the first time somebody writes a phrase.
 */
export function assertDateParser<TValue>(
  value: TValue,
  what = "dateParser",
): DateParser {
  if (!isDateParser(value)) {
    throw new ConfigError(
      `${what} is not a date parser. It must be an object shaped like:\n${DATE_PARSER_SHAPE}`,
      { received: describe(value) },
    );
  }

  return value;
}

/**
 * Whether a value is a {@link DateParser}: an object with a `parse` function,
 * and a `parseDate` function when it has one. A function's signature cannot
 * be checked; what it returns is, on every call (`readResults`, `readDate`).
 */
function isDateParser(value: unknown): value is DateParser {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "parse" in value &&
    typeof value.parse === "function" &&
    (!("parseDate" in value) ||
      value.parseDate === undefined ||
      typeof value.parseDate === "function")
  );
}

/** The parser to use: the one given, or `chrono-node`. */
function dateParserFor(
  parser: DateParser | undefined,
  what: string,
  phrase: string,
): DateParser {
  return parser ?? loadChrono(what, phrase);
}

/** The single date a phrase names, checked. */
function readDate(
  parser: DateParser,
  text: string,
  now: number,
  what: string,
): Date | null {
  if (!parser.parseDate) {
    return readResults(parser, text, now, what)[0]?.start.date() ?? null;
  }

  const date = parser.parseDate(text, new Date(now), { forwardDate: true });

  if (date !== null && !isValidDate(date)) {
    throw new ConfigError(
      `The date parser's parseDate returned ${describe(date)} for "${text}" in ${what}; it must return a valid Date or null`,
      { text, received: describe(date) },
    );
  }

  return date;
}

/**
 * Every date a phrase names, checked against {@link DateParseResult}.
 *
 * The checks are what make a custom parser safe to accept: the interval is
 * read from whatever the results do *not* cover, so a result that says it
 * starts somewhere its words are not would quietly turn "every 2 days from
 * payday" into some other interval.
 */
function readResults(
  parser: DateParser,
  text: string,
  now: number,
  what: string,
): DateParseResult[] {
  // Declared as results, and checked as a plain-JavaScript parser may
  // return anything.
  const results = parser.parse(text, new Date(now), {
    forwardDate: true,
  });

  const fail = <TReceived>(problem: string, received: TReceived): never => {
    throw new ConfigError(
      `The date parser's parse returned ${problem} for "${text}" in ${what}. Each result must be shaped like { index, text, start: { date() }, end? }, with text found at index in the phrase`,
      { text, received: describe(received) },
    );
  };

  if (!Array.isArray(results)) {
    return fail("something other than an array", results);
  }

  for (const result of results) {
    if (typeof result !== "object" || result === null) {
      fail("a result that is not an object", result);
    }

    if (
      typeof result.index !== "number" ||
      typeof result.text !== "string" ||
      text.slice(result.index, result.index + result.text.length) !==
        result.text
    ) {
      fail(
        `a result whose text is not at its index (index ${String(result.index)}, text ${JSON.stringify(result.text)})`,
        result,
      );
    }

    for (const end of ["start", "end"] as const) {
      const component = result[end];

      if (end === "end" && (component === undefined || component === null)) {
        continue;
      }

      if (
        typeof component?.date !== "function" ||
        !isValidDate(component.date())
      ) {
        fail(`a result whose ${end}.date() is not a valid Date`, result);
      }
    }
  }

  return results;
}

/** Whether a value is a `Date` holding an actual instant. */
function isValidDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

/** A short description of a value, for an error's fields. */
function describe<TValue>(value: TValue): string {
  if (value === null || value === undefined) {
    return String(value);
  }

  if (value instanceof Date) {
    return `Date(${value.toString()})`;
  }

  try {
    return JSON.stringify(value)?.slice(0, 200) ?? typeof value;
  } catch {
    return typeof value;
  }
}

/** `chrono-node`, loaded on first use and kept. */
let chrono: DateParser | undefined;

/**
 * Loads `chrono-node`, or explains what to install — or pass — instead.
 *
 * Loaded lazily, so its 2.7MB of parsing rules cost only the callers who write
 * a phrase — and synchronously through Bun's `import.meta.require`, so a
 * builder method can read a phrase and fail on the spot instead of deferring
 * every mistake to an `await` somewhere later.
 */
function loadChrono(what: string, phrase: string): DateParser {
  if (chrono) {
    return chrono;
  }

  try {
    chrono = checkChrono(
      import.meta.require("chrono-node"),
      installedChronoVersion(),
    );
  } catch (error) {
    // The checks' own refusal stands; anything else is a failed load.
    if (error instanceof ConfigError) {
      throw error;
    }
    throw missingChronoError(what, phrase, String(error));
  }
  return chrono;
}

/** The installed `chrono-node` version, when its manifest can be read. */
function installedChronoVersion(): string | undefined {
  try {
    return readManifestVersion(import.meta.require("chrono-node/package.json"));
  } catch {
    // A package whose exports hide its manifest. The shape check still runs.
    return undefined;
  }
}

/** A package manifest's `version`, when it is a string. */
function readManifestVersion(manifest: unknown): string | undefined {
  if (typeof manifest !== "object" || manifest === null) {
    return undefined;
  }
  return "version" in manifest && typeof manifest.version === "string"
    ? manifest.version
    : undefined;
}

/**
 * The error for a phrase with no parser to read it: which `chrono-node` to
 * install, and the interface to implement instead.
 */
export function missingChronoError(
  what: string,
  phrase: string,
  cause?: string,
): ConfigError {
  return new ConfigError(
    `${what} is a phrase ("${phrase}"), which needs a date parser. Either install chrono-node ${CHRONO_VERSION_RANGE} (bun add chrono-node@"${CHRONO_VERSION_RANGE}"), or pass your own as the dateParser option, an object shaped like:\n${DATE_PARSER_SHAPE}`,
    {
      phrase,
      chronoVersionRange: CHRONO_VERSION_RANGE,
      ...(cause ? { cause } : {}),
    },
  );
}

/**
 * Checks a loaded `chrono-node` against the versions and the interface this is
 * written for.
 *
 * A version outside the range is refused even when its shape happens to fit:
 * a major version is exactly where a parsing library changes what a phrase
 * means without changing its function signatures.
 */
export function checkChrono(
  module: unknown,
  version: string | undefined,
): DateParser {
  if (
    version !== undefined &&
    !Bun.semver.satisfies(version, CHRONO_VERSION_RANGE)
  ) {
    throw new ConfigError(
      `chrono-node ${version} is installed, but ${CHRONO_VERSION_RANGE} is required (bun add chrono-node@"${CHRONO_VERSION_RANGE}"), or pass your own as the dateParser option, an object shaped like:\n${DATE_PARSER_SHAPE}`,
      { installed: version, chronoVersionRange: CHRONO_VERSION_RANGE },
    );
  }

  return assertDateParser(module, `chrono-node${version ? ` ${version}` : ""}`);
}
