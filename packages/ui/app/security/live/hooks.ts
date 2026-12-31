/** Screens' hooks on the live feed: listening, wanting a topic, and counting new rows. */
import type {
  LiveData,
  LiveListener,
  LiveMessageName,
  LiveTopicKind,
} from "./context";
import { use, useEffect, useRef, useState } from "react";
import { LiveFeedContext } from "./context";

/** Calls `listener` for each message named in `names` while mounted. */
export function useLiveMessages<N extends LiveMessageName>(
  names: readonly N[],
  listener: LiveListener<N>,
): void {
  const feed = use(LiveFeedContext);
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  // The names as given, re-read only when their key changes.
  const named = useRef(names);
  named.current = names;
  const key = names.join(",");
  useEffect(() => {
    const offs = named.current.map((name) =>
      feed.listen(name, (data) => latest.current(data)),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [feed, key]);
}

/** Subscribes the stream to the scope's `kind` topic (`events:<scope>`, `overview:<scope>`) while mounted and `enabled`. */
export function useLiveTopic(kind: LiveTopicKind, enabled = true): void {
  const feed = use(LiveFeedContext);
  useEffect(
    () => (enabled ? feed.want(kind) : undefined),
    [feed, kind, enabled],
  );
}

/**
 * Counts the live messages named in `names` that `matches` accepts, for a
 * list's "N new — show" chip; `reset` zeroes it (when the list is
 * refetched).
 */
export function useNewCount<N extends LiveMessageName>(
  names: readonly N[],
  matches: (data: LiveData<N>) => boolean = () => true,
): { count: number; reset: () => void } {
  const [count, setCount] = useState(0);
  useLiveMessages(names, (data) => {
    if (matches(data)) setCount((n) => n + 1);
  });
  return { count, reset: () => setCount(0) };
}
