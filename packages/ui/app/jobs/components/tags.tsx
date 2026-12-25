/**
 * Tag renderers for `t.rich` messages, made outside any render so a screen
 * passes a stable function (React would otherwise see a new component on
 * every render).
 */
import type { ReactNode } from "react";
import type { RelativeTimeProps } from "./RelativeTime";
import { RelativeTime } from "./RelativeTime";

/** A `<code>` tag: the message's tagged words as code. */
export function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** A tag that renders `node` in its place, whatever the message tags. */
export function nodeTag(node: ReactNode): () => ReactNode {
  return () => node;
}

/** A tag that renders `value` as a relative time ("3m ago"), whatever the message tags. */
export function relativeTimeTag(
  value: RelativeTimeProps["value"],
): () => ReactNode {
  return () => <RelativeTime value={value} />;
}
