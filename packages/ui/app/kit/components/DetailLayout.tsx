import type { ReactNode } from "react";

/** Props of {@link DetailLayout}. */
export interface DetailLayoutProps {
  /** The record: its facts (a `KeyValue` card), its history, related lists. */
  children: ReactNode;
  /** The side column: status and the actions, kept in view while the main column scrolls. */
  side?: ReactNode;
  /** A `data-testid` on the layout. */
  testId?: string;
}

/**
 * A detail page's body: from 1024 px the record (8 of 12 columns) beside a
 * side column (4 of 12) that stays in view; narrower, one column with the
 * side first, so the status and actions come before the long record. The
 * side is first in the document too, so reading and tab order match.
 */
export function DetailLayout({ children, side, testId }: DetailLayoutProps) {
  return (
    <div
      className="detail-layout"
      data-side={side === undefined ? undefined : ""}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {side !== undefined && (
        <aside className="detail-layout-side">{side}</aside>
      )}
      <div className="detail-layout-main">{children}</div>
    </div>
  );
}
