/**
 * One sign-in page: its heading (the page's one `h1`) and content in the
 * card, and its secondary links under it. It names the browser tab, and on
 * a move from another page it puts focus on its heading, so a screen reader
 * announces where the person is now.
 */
import type { ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
import { brandedTitle } from "../../../lib/kit/browser/brand";
import { useAuth } from "../context";

/** Whether a page has been shown since the app started: the first one keeps the browser's focus. */
let shown = false;

/** Props of {@link Page}. */
export interface PageProps {
  /** The page's heading, also the tab's title. */
  title: string;
  /** A sentence under the heading, or nothing. */
  intro?: ReactNode;
  /** The page's form or message. */
  children?: ReactNode;
  /** Links under the card ("No account? Create one"). */
  below?: ReactNode;
}

/** A page in the card frame; see the module comment. */
export function Page({ title, intro, children, below }: PageProps) {
  const { config } = useAuth();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  // One source for the tab's title, as the shell writes it and every UI does.
  useEffect(() => {
    document.title = brandedTitle(title, config.brand);
  }, [config.brand, title]);

  useEffect(() => {
    if (shown) heading.current?.focus({ preventScroll: true });
    shown = true;
  }, []);

  return (
    <>
      <section
        className="auth-card"
        aria-labelledby={headingId}
      >
        <h1
          ref={heading}
          id={headingId}
          className="auth-title"
          tabIndex={-1}
        >
          {title}
        </h1>
        {intro !== undefined && <p className="auth-intro">{intro}</p>}
        {children}
      </section>
      {below !== undefined && <div className="auth-below">{below}</div>}
    </>
  );
}
