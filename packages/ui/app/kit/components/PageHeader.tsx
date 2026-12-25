import type { ReactNode } from "react";
import { Fragment } from "react";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** The header's own words. */
const HEADER_TEXT = defineMessages("kit.pageHeader", {
  /** The name of the nav holding the way back up. */
  breadcrumb: "Breadcrumb",
});

/** Props of {@link PageHeader}. */
export interface PageHeaderProps {
  /** The screen's title: its one level-1 heading. */
  title: ReactNode;
  /**
   * The way back up, outermost first, each a link (the UI's own `Link`):
   * drawn in a "Breadcrumb" nav before the title, separated by "/".
   */
  breadcrumb?: readonly ReactNode[];
  /** Status beside the title: badges, a count. */
  badges?: ReactNode;
  /** One line under the title saying what the screen is for. */
  description?: ReactNode;
  /** The screen's actions, at the right (below on a phone): one primary, the rest secondary. */
  actions?: ReactNode;
  /** A `data-testid` on the header. */
  testId?: string;
}

/**
 * A screen's header: breadcrumb, title with its status, a one-line
 * description, and the actions at the right. Inside the screen's `.screen`.
 * A `<div>`, not a `<header>`: the page's one banner is the app header,
 * and a mounted UI or a "tabs" shell may have no `<main>` around it.
 */
export function PageHeader({
  title,
  breadcrumb,
  badges,
  description,
  actions,
  testId,
}: PageHeaderProps) {
  const t = useText(HEADER_TEXT);
  return (
    <div
      className="page-header"
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {breadcrumb !== undefined && breadcrumb.length > 0 && (
        <nav
          aria-label={t("breadcrumb")}
          className="page-header-breadcrumb"
        >
          {breadcrumb.map((crumb, index) => (
            // The crumbs are a fixed path, so their place is their identity.
            // eslint-disable-next-line react/no-array-index-key
            <Fragment key={index}>
              {crumb}
              <span aria-hidden="true"> / </span>
            </Fragment>
          ))}
        </nav>
      )}
      <div className="page-header-main">
        <div className="page-header-heading">
          <h1 className="screen-title">{title}</h1>
          {badges}
        </div>
        {actions !== undefined && (
          <div className="page-header-actions">{actions}</div>
        )}
      </div>
      {description !== undefined && (
        <p className="page-header-description">{description}</p>
      )}
    </div>
  );
}
