/**
 * The tag renderers the policy screens' messages use: a message's tagged
 * words as code or strong text, as a link, or a node in the tag's place.
 * Module-level functions, so no renderer is made in a render.
 */
import type { ReactNode } from "react";
import { Link } from "../../router";

/** A `<code>` tag: the message's tagged words as code. */
export function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** A `<strong>` tag: the message's tagged words in bold. */
export function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** A tag that renders `node` in its place, whatever the message tags. */
export function nodeTag(node: ReactNode): () => ReactNode {
  return () => node;
}

/** A tag linking its words to `to`, with `testId` as the link's test id. */
export function linkTag(
  to: string,
  testId: string,
): (children: ReactNode) => ReactNode {
  return (children) => (
    <Link
      to={to}
      data-testid={testId}
    >
      {children}
    </Link>
  );
}
