/**
 * The kit's formatters, bound to one locale: numbers, sizes, percentages,
 * durations, dates and times, relative times, lists and units, each on the
 * platform's `Intl`, each `Intl` object built once per locale and reused.
 * Browser-safe and pure: nothing done at load.
 */

/** A date or time style, as `Intl.DateTimeFormat`'s `dateStyle`. */
export type UiDateStyle = "short" | "medium" | "long" | "full";

/** The formatters of one locale (`useFormat()` in a UI's app). */
export interface UiFormats {
  /** The locale they format for. */
  readonly locale: string;
  /** A number (`12,345`, `0.25`), with `Intl.NumberFormat` options when given. */
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  /**
   * A size in bytes in binary units: `912 B`, `1.5 KiB`, `412.3 MiB`. A
   * missing size (`undefined`, `null`, negative, not finite) is `fallback`,
   * `"—"` by default, never `0 B`.
   */
  bytes: (value: number | null | undefined, fallback?: string) => string;
  /** A ratio as a percentage: `0.25` is `25%`, with at most `digits` decimals (default 0). */
  percent: (ratio: number, digits?: number) => string;
  /** A duration in milliseconds, in its two largest units: `1h 5m`, `42s`, `250ms`. */
  duration: (ms: number) => string;
  /** A date, in a style (default `"medium"`). */
  date: (value: Date | number, style?: UiDateStyle) => string;
  /** A time of day, in a style (default `"short"`). */
  time: (value: Date | number, style?: UiDateStyle) => string;
  /** A date and time, each in a style (default `"medium"` and `"short"`). */
  dateTime: (
    value: Date | number,
    dateStyle?: UiDateStyle,
    timeStyle?: UiDateStyle,
  ) => string;
  /**
   * `ms` relative to `now`, in the largest unit that keeps the number at
   * least one: `3m ago`, `in 2h`, `now`, `yesterday`. An instant up to
   * `tolerance` milliseconds ahead (default 1000) reads as now.
   */
  relative: (ms: number, now: number, tolerance?: number) => string;
  /** Items joined as the language joins a list: `a, b and c` (`"conjunction"`), `a, b or c` (`"disjunction"`). */
  list: (
    items: readonly string[],
    type?: "conjunction" | "disjunction" | "unit",
  ) => string;
  /** A value in a unit `Intl` knows (`"second"`, `"kilometer-per-hour"`), short by default. */
  unit: (
    value: number,
    unit: string,
    display?: "short" | "long" | "narrow",
  ) => string;
}

/** The binary units {@link UiFormats.bytes} steps through. */
const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

/** Relative-time units from the smallest up, with the seconds each spans. */
const RELATIVE_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["second", 1],
  ["minute", 60],
  ["hour", 3_600],
  ["day", 86_400],
  ["week", 604_800],
  ["month", 2_629_800],
  ["year", 31_557_600],
];

/** When {@link UiFormats.relative} moves to the next unit: 45 s, 45 min, 22 h, 6 d, 4 w, 11 mo. */
const RELATIVE_THRESHOLDS: readonly number[] = [45, 45, 22, 6, 4, 11];

/** Duration units from the largest down, with the milliseconds each spans. */
const DURATION_UNITS: readonly [string, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1_000],
  ["millisecond", 1],
];

/** The formatters of `locale`. */
export function createFormats(locale: string): UiFormats {
  const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
  const numberFormat = (
    key: string,
    options: Intl.NumberFormatOptions,
  ): Intl.NumberFormat => {
    let found = cache.get(key) as Intl.NumberFormat | undefined;
    if (found === undefined) {
      found = new Intl.NumberFormat(locale, options);
      cache.set(key, found);
    }
    return found;
  };
  const dateFormat = (
    key: string,
    options: Intl.DateTimeFormatOptions,
  ): Intl.DateTimeFormat => {
    let found = cache.get(key) as Intl.DateTimeFormat | undefined;
    if (found === undefined) {
      found = new Intl.DateTimeFormat(locale, options);
      cache.set(key, found);
    }
    return found;
  };
  const plain = numberFormat("n", {});
  const wholeBytes = numberFormat("b0", { maximumFractionDigits: 0 });
  const byteFormat = numberFormat("b1", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const lists = new Map<string, Intl.ListFormat>();
  const listFormat = (type: Intl.ListFormatType): Intl.ListFormat => {
    let found = lists.get(type);
    if (found === undefined) {
      found = new Intl.ListFormat(locale, {
        type,
        style: type === "unit" ? "narrow" : "long",
      });
      lists.set(type, found);
    }
    return found;
  };
  let relativeFormat: Intl.RelativeTimeFormat | undefined;

  return {
    locale,
    number: (value, options) =>
      options === undefined
        ? plain.format(value)
        : numberFormat(`o${JSON.stringify(options)}`, options).format(value),
    bytes: (value, fallback = "—") => {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        return fallback;
      }
      let size = value;
      let index = 0;
      while (size >= 1024 && index < BYTE_UNITS.length - 1) {
        size /= 1024;
        index += 1;
      }
      const unit = BYTE_UNITS[index]!;
      return index === 0
        ? `${wholeBytes.format(size)} ${unit}`
        : `${byteFormat.format(size)} ${unit}`;
    },
    percent: (ratio, digits = 0) =>
      numberFormat(`p${digits}`, {
        style: "percent",
        maximumFractionDigits: digits,
      }).format(ratio),
    duration: (ms) => {
      const sign = ms < 0 ? -1 : 1;
      let left = Math.abs(ms);
      const parts: string[] = [];
      for (const [unit, size] of DURATION_UNITS) {
        if (parts.length === 2) break;
        const count = Math.floor(left / size);
        if (count > 0 || (unit === "millisecond" && parts.length === 0)) {
          parts.push(
            numberFormat(`u${unit}narrow`, {
              style: "unit",
              unit,
              unitDisplay: "narrow",
            }).format(sign * count),
          );
          left -= count * size;
        } else if (parts.length > 0) {
          break;
        }
      }
      return listFormat("unit").format(parts);
    },
    date: (value, style = "medium") =>
      dateFormat(`d${style}`, { dateStyle: style }).format(value),
    time: (value, style = "short") =>
      dateFormat(`t${style}`, { timeStyle: style }).format(value),
    dateTime: (value, dateStyle = "medium", timeStyle = "short") =>
      dateFormat(`dt${dateStyle}${timeStyle}`, { dateStyle, timeStyle }).format(
        value,
      ),
    relative: (ms, now, tolerance = 1_000) => {
      relativeFormat ??= new Intl.RelativeTimeFormat(locale, {
        numeric: "auto",
        style: "narrow",
      });
      let seconds = (ms - now) / 1_000;
      if (seconds > 0 && seconds <= tolerance / 1_000) seconds = 0;
      const abs = Math.abs(seconds);
      let index = 0;
      while (
        index < RELATIVE_THRESHOLDS.length &&
        abs / RELATIVE_UNITS[index]![1] >= RELATIVE_THRESHOLDS[index]!
      ) {
        index += 1;
      }
      const [unit, size] = RELATIVE_UNITS[index]!;
      return relativeFormat.format(Math.round(seconds / size), unit);
    },
    list: (items, type = "conjunction") => listFormat(type).format(items),
    unit: (value, unit, display = "short") =>
      numberFormat(`u${unit}${display}`, {
        style: "unit",
        unit,
        unitDisplay: display,
      }).format(value),
  };
}
