import type { ReactNode } from "react";
import { cx } from "./classNames";

/** One figure of a {@link StatStrip}. */
export interface StatItem {
  /** What it counts, e.g. "Refused". */
  label: string;
  /** The figure, formatted. */
  value: ReactNode;
  /** A note under it: a trend, "of 5", a time. */
  hint?: ReactNode;
  /** Colours the figure for a state worth noticing. Default `"neutral"`. */
  tone?: "neutral" | "success" | "warning" | "danger";
  /** A stable React key; the label by default. */
  key?: string;
}

/** Props of {@link StatStrip}. */
export interface StatStripProps {
  /** The strip's accessible name, e.g. "Summary". */
  label: string;
  /** The figures, in order; up to six fit one row on a wide screen. */
  items: readonly StatItem[];
  /** A `data-testid` on the strip. */
  testId?: string;
}

/**
 * A row of key figures: six across from 1280 px, three from 480 px, two
 * below. A definition list, so each figure is read with its label.
 */
export function StatStrip({ label, items, testId }: StatStripProps) {
  return (
    <dl
      className="stat-strip"
      aria-label={label}
      data-count={Math.min(items.length, 6)}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {items.map((item) => (
        <div
          key={item.key ?? item.label}
          className="stat-strip-item"
        >
          <dt className="stat-strip-label">{item.label}</dt>
          <dd
            className={cx(
              "stat-strip-value",
              item.tone !== undefined &&
                item.tone !== "neutral" &&
                `stat-strip-value-${item.tone}`,
            )}
          >
            {item.value}
          </dd>
          {item.hint !== undefined && (
            <dd className="stat-strip-hint">{item.hint}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}
