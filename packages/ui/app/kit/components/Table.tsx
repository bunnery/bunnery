import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { cx } from "./classNames";
import { labelColumns } from "./tableColumns";

/** Props of {@link Table}. */
export interface TableProps {
  /** Accessible name of the table (rendered as a visually hidden caption). */
  label: string;
  /** Extra class names on the `<table>`. */
  className?: string;
  /** The `<table>`'s `data-testid`, for tests. */
  testId?: string;
  /**
   * Shown instead of the table, header and all, when given: the list's
   * `EmptyState` while it has no rows
   * (`empty={rows.length === 0 ? <EmptyState … /> : undefined}`).
   */
  empty?: ReactNode;
  /**
   * Whether each row becomes a card below 720 px (its cells as label and
   * value pairs, the first cell its title). Default `true`; `false` keeps
   * the table, scrolling inside its region, for a grid whose columns must
   * stay aligned.
   */
  cards?: boolean;
  /** `<thead>` / `<tbody>`. */
  children: ReactNode;
}

/**
 * A table in a scrollable, focusable region with a sticky header. Keyboard
 * users can scroll a wide table because the region is tabbable. Below
 * 720 px its rows become cards ({@link TableProps.cards}); a header cell's
 * `data-priority` (2 or 3) hides its column on narrower screens (the base
 * styles' "Column priorities").
 */
export function Table({
  label,
  className,
  testId,
  empty,
  cards = true,
  children,
}: TableProps) {
  const ref = useRef<HTMLTableElement>(null);
  const shown = empty === undefined || empty === null || empty === false;

  // Rows render in their own components and change on their own, so the
  // labels follow every change to the table, not only this component's.
  useLayoutEffect(() => {
    const table = ref.current;
    if (table === null) return;
    labelColumns(table);
    if (typeof MutationObserver !== "function") return;
    const observer = new MutationObserver(() => labelColumns(table));
    observer.observe(table, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [shown]);

  if (!shown) return <>{empty}</>;
  return (
    <div
      className="table-wrap"
      role="region"
      aria-label={label}
      // A scrollable region must be reachable by keyboard.
      tabIndex={0}
      {...(cards ? { "data-cards": "" } : {})}
    >
      <table
        ref={ref}
        className={cx("table", className)}
        {...(testId === undefined ? {} : { "data-testid": testId })}
      >
        <caption className="visually-hidden">{label}</caption>
        {children}
      </table>
    </div>
  );
}
