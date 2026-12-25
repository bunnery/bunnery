import { browserFormats } from "../../format";

/** A unit an age or window is typed in. */
export type DurationUnit = "minutes" | "hours" | "days";

/** Milliseconds per unit. */
export const UNIT_MS: Readonly<Record<DurationUnit, number>> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
};

/** Converts an amount in a unit to whole milliseconds (`undefined` for an empty or negative amount). */
export function toMs(
  amount: number | undefined,
  unit: DurationUnit,
): number | undefined {
  if (amount === undefined || !Number.isFinite(amount) || amount < 0) {
    return undefined;
  }
  return Math.round(amount * UNIT_MS[unit]);
}

/**
 * Formats milliseconds compactly, in its two largest units, with the kit's
 * duration formatter in the browser's locale: `90000` → `1m 30s`,
 * `3600000` → `1h`, `250` → `250ms`. From a second up it is rounded to
 * whole seconds, so `1500` reads `2s`.
 */
export function formatMs(ms: number): string {
  return browserFormats().duration(
    ms < 1000 ? ms : Math.round(ms / 1000) * 1000,
  );
}

/** A rate window as typed: all digits is milliseconds, anything else a duration phrase the API parses (`"1 minute"`). */
export function parseWindow(text: string): number | string | undefined {
  const trimmed = text.trim();
  if (trimmed === "") {
    return undefined;
  }
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}
