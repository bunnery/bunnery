/**
 * Durations as the security API writes and reads them (`"15m"`, `"1h 30m"`,
 * `"90s"`), in the browser: the grammar of @bunnery/common's `parseDuration`,
 * which the API checks the idle timeout's setting with, so the Sessions
 * screen refuses exactly what the API would (@bunnery/common is not
 * browser-safe, so it is restated here; `durationUnits.test.ts` holds the
 * two to the same answers).
 */

/** Milliseconds in each unit a duration may be written in. */
const UNITS: readonly (readonly [RegExp, number])[] = [
  [/^(?:ms|milliseconds?)$/i, 1],
  [/^(?:s|secs?|seconds?)$/i, 1_000],
  [/^(?:m|mins?|minutes?)$/i, 60_000],
  [/^(?:h|hrs?|hours?)$/i, 3_600_000],
  [/^(?:d|days?)$/i, 86_400_000],
  [/^(?:w|wks?|weeks?)$/i, 604_800_000],
  [/^(?:mo|mons?|months?)$/i, 2_629_800_000],
  [/^(?:y|yrs?|years?)$/i, 31_557_600_000],
];

/** One `<number><unit>` pair, with or without a space between them. */
const PART = /(\d+(?:\.\d+)?)\s*([a-z]+)/gi;

/** A duration's milliseconds (`"1h 30m"` is 5,400,000); `null` when it is not one. */
export function parseDuration(input: string): number | null {
  const text = input.trim();
  if (text.length === 0) return null;
  let total = 0;
  let matched = false;
  for (const part of text.matchAll(PART)) {
    const unit = UNITS.find(([pattern]) => pattern.test(part[2]!));
    if (unit === undefined) return null;
    total += Number(part[1]) * unit[1];
    matched = true;
  }
  if (!matched) return null;
  return text.replace(PART, "").trim().length === 0 ? total : null;
}

/** A length of time in words, to the second: `15 minutes`, `1 hour 30 minutes`, `1 minute 30 seconds`. */
export function durationWords(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [
    hours > 0 ? unit(hours, "hour") : "",
    minutes > 0 ? unit(minutes, "minute") : "",
    seconds > 0 ? unit(seconds, "second") : "",
  ].filter(Boolean);
  return parts.length === 0 ? "0 seconds" : parts.join(" ");
}
