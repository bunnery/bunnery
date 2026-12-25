/**
 * One sign-in page: its heading (the page's one `h1`) and content in the
 * card, and its secondary links under it. It names the browser tab, and on
 * a move from another page it puts focus on its heading, so a screen reader
 * announces where the person is now. As one page in a host's layout
 * (`single`), it does neither and titles itself with an `h2`.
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
  const { config, single = false } = useAuth();
  const Heading = single ? "h2" : "h1";
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  // One source for the tab's title, as the shell writes it and every UI does.
  useEffect(() => {
    if (!single) document.title = brandedTitle(title, config.brand);
  }, [config.brand, single, title]);

  useEffect(() => {
    if (single) return;
    if (shown) heading.current?.focus({ preventScroll: true });
    shown = true;
  }, [single]);

  return (
    <>
      <section
        className="auth-card"
        aria-labelledby={headingId}
      >
        <Heading
          ref={heading}
          id={headingId}
          className="auth-title"
          tabIndex={-1}
        >
          {title}
        </Heading>
        {intro !== undefined && <p className="auth-intro">{intro}</p>}
        {children}
      </section>
      {below !== undefined && <div className="auth-below">{below}</div>}
    </>
  );
}
