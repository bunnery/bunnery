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

/** Formats a bucket's minute in the browser's time zone. */
const minuteFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});

/** `"12:04"` for a bucket start. */
export function formatMinute(at: number): string {
  return minuteFormat.format(new Date(at));
}

/** Reads the window from its URL value, falling back to the default. */
export function parseWindowParam(raw: string | null): ThroughputWindow {
  const value = Number(raw);
  return (
    THROUGHPUT_WINDOWS.find((window) => window === value) ?? DEFAULT_WINDOW
  );
}
