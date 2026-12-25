/**
 * The move from one page to the next, with the kit's loading-to-content
 * transition: each page sits in a wrapper keyed by its path, so when the
 * path changes the new page fades in while a copy of the old one, laid over
 * the place it left, fades out (opacity only: nothing moves, the layout is
 * never shifted). The copy is a copy of the old page's elements, not the old
 * page again, so nothing of it runs twice. Under reduced motion neither is
 * drawn.
 */
import type { ReactNode } from "react";
import { revealOnLeave } from "../../kit/components/reveal";

/** Props of {@link PageSwap}. */
export interface PageSwapProps {
  /** Which page this is: a change starts the move. */
  id: string;
  /** The page. */
  children: ReactNode;
}

/** Shows `children`, moving between pages as the module comment says. */
export function PageSwap({ id, children }: PageSwapProps) {
  return (
    <div className="auth-swap">
      <div
        key={id}
        ref={revealOnLeave}
        className="auth-swap-page"
      >
        {children}
      </div>
    </div>
  );
}
