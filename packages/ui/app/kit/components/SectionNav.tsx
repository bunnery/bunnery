import type { MouseEvent, ReactNode } from "react";
import { useUrlTab } from "../hooks/useUrlTab";
import { useRouter } from "../routing";

/** One section of a {@link SectionNav}. */
export interface SectionNavItem<V extends string> {
  /** The section's value in the URL, e.g. `"limits"`. */
  value: V;
  /** The link's text, and the section's accessible name. */
  label: string;
}

/** Props of {@link SectionNav}. */
export interface SectionNavProps<V extends string> {
  /** The sections, in order. */
  items: readonly SectionNavItem<V>[];
  /** The query parameter holding the selected section, e.g. `"tab"`; the other parameters are kept. */
  param: string;
  /** The section shown when `param` is absent or names none; it is left out of its own link's URL. */
  defaultValue: V;
  /** The nav's accessible name, e.g. "Policy layers". */
  label: string;
  /** The selected section's body. */
  children: ReactNode;
  /** A `data-testid` on the layout. */
  testId?: string;
}

/** Whether a click should be left to the browser (new tab, download, modified). */
function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.defaultPrevented
  );
}

/**
 * A long form's sections as a nav of links beside the selected one's body:
 * from 1024 px a column (3 of 12) that stays in view, the body in the other
 * 9; narrower, the links wrap above the body, so none hides behind a
 * sideways scroll as a row of many tabs does. The section is in the URL
 * (`param`), like `UrlTabs`, so a link opens it and Back returns; a
 * selection replaces the history entry, as a tab's does.
 */
export function SectionNav<V extends string>({
  items,
  param,
  defaultValue,
  label,
  children,
  testId,
}: SectionNavProps<V>) {
  const { location, navigate, href } = useRouter();
  const value = useUrlTab(param, items, defaultValue);
  const selected = items.find((item) => item.value === value);
  /** The app path selecting `next`, the other parameters kept. */
  const pathOf = (next: V) => {
    const params = new URLSearchParams(location.search);
    if (next === defaultValue) params.delete(param);
    else params.set(param, next);
    const query = params.toString();
    return `${location.path ?? "/"}${query ? `?${query}` : ""}`;
  };
  return (
    <div
      className="section-nav-layout"
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <nav
        className="section-nav"
        aria-label={label}
      >
        <ul>
          {items.map((item) => {
            const to = pathOf(item.value);
            return (
              <li key={item.value}>
                <a
                  className="section-nav-link"
                  href={href(to)}
                  aria-current={item.value === value ? "page" : undefined}
                  onClick={(event) => {
                    if (isModifiedClick(event)) return;
                    event.preventDefault();
                    navigate(to, { replace: true });
                  }}
                >
                  {item.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <section
        className="section-nav-body"
        aria-label={selected?.label ?? label}
      >
        {children}
      </section>
    </div>
  );
}
