import type { ReactNode } from "react";
import { useId, useState } from "react";
import { PHONE_FRAME_QUERY, useMediaQuery } from "../hooks/useMediaQuery";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** The toolbar's own words. */
const TOOLBAR_TEXT = defineMessages("kit.toolbar", {
  /** The button that shows the filters folded away. */
  filters: "Filters",
  /** The same, with how many of them are set. */
  filtersActive: "Filters ({count})",
});

/** Props of {@link Toolbar}. */
export interface ToolbarProps {
  /** The toolbar's accessible name, e.g. "Filters". */
  label: string;
  /** The search field, always shown first. */
  search?: ReactNode;
  /** The filters shown inline (up to three); on a phone they move behind the "Filters" button. */
  filters?: ReactNode;
  /** The rest of the filters, behind the "Filters" button. */
  more?: ReactNode;
  /** How many filters are set, shown on the button: "Filters (2)". */
  activeCount?: number;
  /** The set filters as removable chips, under the bar. */
  chips?: ReactNode;
  /** Actions at the bar's end (export, refresh). */
  actions?: ReactNode;
  /** Wraps the bar in a `<form>` with this submit handler, for filters applied together. */
  onSubmit?: () => void;
  /** A `data-testid` on the toolbar. */
  testId?: string;
}

/**
 * The bar above a list: search, a few inline filters, a "Filters (n)"
 * button opening the rest in a panel under the bar, the set filters as
 * chips, and the list's actions. On a phone only the search stays in the
 * bar; every filter is in the panel.
 */
export function Toolbar({
  label,
  search,
  filters,
  more,
  activeCount = 0,
  chips,
  actions,
  onSubmit,
  testId,
}: ToolbarProps) {
  const t = useText(TOOLBAR_TEXT);
  const phone = useMediaQuery(PHONE_FRAME_QUERY);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const inline = phone ? undefined : filters;
  const hidden = phone ? (
    <>
      {filters}
      {more}
    </>
  ) : (
    more
  );
  const hasHidden = (phone && filters !== undefined) || more !== undefined;
  const body = (
    <>
      <div className="toolbar-bar">
        {search !== undefined && <div className="toolbar-search">{search}</div>}
        {inline !== undefined && (
          <div className="toolbar-filters">{inline}</div>
        )}
        {hasHidden && (
          <button
            type="button"
            className="btn toolbar-more"
            aria-expanded={open}
            aria-controls={panelId}
            data-testid="toolbar-more"
            onClick={() => setOpen((was) => !was)}
          >
            {activeCount > 0
              ? t("filtersActive", { count: activeCount })
              : t("filters")}
          </button>
        )}
        {actions !== undefined && (
          <div className="toolbar-actions">{actions}</div>
        )}
      </div>
      {hasHidden && (
        <div
          id={panelId}
          className="toolbar-panel"
          hidden={!open}
          data-testid="toolbar-panel"
        >
          {hidden}
        </div>
      )}
      {chips !== undefined && <div className="toolbar-chips">{chips}</div>}
    </>
  );
  const props = {
    className: "toolbar",
    "aria-label": label,
    ...(testId === undefined ? {} : { "data-testid": testId }),
  };
  return onSubmit === undefined ? (
    <div
      role="group"
      {...props}
    >
      {body}
    </div>
  ) : (
    <form
      {...props}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {body}
    </form>
  );
}
