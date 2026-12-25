/** The windows offered, in minutes (the API allows 1..1440). */
export const THROUGHPUT_WINDOWS = [15, 60, 360, 1440] as const;

/** One window. */
export type ThroughputWindow = (typeof THROUGHPUT_WINDOWS)[number];

/** The default window. */
export const DEFAULT_WINDOW: ThroughputWindow = 60;

/** The keys of the windows' labels, in `THROUGHPUT_TEXT`. */
export const WINDOW_LABELS = {
  15: "window15",
  60: "window60",
  360: "window360",
  1440: "window1440",
} as const satisfies Readonly<Record<ThroughputWindow, string>>;

/** Height of the plot, in viewBox units. */
export const PLOT_HEIGHT = 120;

/** Gap between stacked segments, in viewBox units. */
export const SEGMENT_GAP = 2;

/** A bucket's minute formatter per locale, each made on its first use. */
const minuteFormats = new Map<string, Intl.DateTimeFormat>();

/** `"12:04"` for a bucket start, in `locale` and the browser's time zone. */
export function formatMinute(at: number, locale: string): string {
  let format = minuteFormats.get(locale);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
    minuteFormats.set(locale, format);
  }
  return format.format(at);
}

/** Reads the window from its URL value, falling back to the default. */
export function parseWindowParam(raw: string | null): ThroughputWindow {
  const value = Number(raw);
  return (
    THROUGHPUT_WINDOWS.find((window) => window === value) ?? DEFAULT_WINDOW
  );
}
