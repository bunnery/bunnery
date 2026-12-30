/**
 * The live stream (ui.md §6): CP5's `GET /live` as server-sent events
 * through @bunnery/client's `./sse` (reconnect with backoff, resume by
 * `Last-Event-ID`), subscribed to the scope's topics the operator may read
 * (`bans:<scope>`, `policy:<scope>`). Each event invalidates the screens'
 * queries, coalesced over 250 ms; a `gap` refetches them. Its state feeds
 * the header's badge and the screens' safety polling.
 *
 * Screens listen for messages by name (`useLiveMessages`) and ask for the
 * scope's `events` (U3's events list, U2's activity feed) and `overview`
 * (U2's traffic chart) topics while they are mounted (`useLiveTopic`);
 * those messages never invalidate a query.
 *
 * The stream reads its own answers (the client's `failures` middleware
 * leaves `GET /live` alone): a 429 (after its `Retry-After`), a 5xx or a
 * lost connection reconnects, with backoff; a 401 or 403 ends it.
 *
 * A page the browser hides (`pagehide`, as it goes into the back/forward
 * cache or away) gives its stream back at once, and with it the operator's
 * live session on the API (an operator holds at most 5); a page restored
 * from that cache (`pageshow` with `persisted`) opens it again, resuming
 * after the last event it saw (`Last-Event-ID`).
 *
 * A new topic set (a screen asks for `events`, the scope changes) opens a
 * new stream the same way: resuming from where the old one was, so what
 * was published while they swapped arrives (#963). The cursor is the
 * stream's last event id, or where the hub was when it subscribed (its
 * `subscribed` message) before any event. `gate.ts` keeps a replayed
 * message from being applied twice, and a topic new to the stream from
 * replaying what predates it.
 */
import type { ClientMiddleware } from "@bunnery/client";
import type { ReactNode } from "react";
import { sse } from "@bunnery/client/sse";
import { useQueryClient } from "@tanstack/react-query";
import { use, useEffect, useMemo, useRef, useState } from "react";
import type { LiveGate } from "./gate";
import { useSecurityClient } from "../context";
import { useIdleCovered } from "../session/idleState";
import { useCanFn } from "../meta/hooks";
import type {
  LiveFeed,
  LiveData,
  LiveListener,
  LiveMessageName,
  LiveState,
  LiveStatus,
  LiveTopicKind,
} from "./context";
import {
  LIVE_COUNTED_LISTS,
  LIVE_INVALIDATION_DELAY_MS,
  LIVE_TOPIC_KINDS,
  LiveFeedContext,
  LiveOptionsContext,
  LiveStatusContext,
} from "./context";
import { keepMarks, liveGate } from "./gate";
import { getText } from "../../kit/i18n";
import { LIVE_TEXT } from "./text";

/** The events that change what a screen shows (invalidating its queries). */
const CHANGES = new Set<LiveMessageName>([
  "ban",
  "ban.changed",
  "policy.published",
  "bundle.compiled",
  "approval.created",
  "approval.decided",
  // The server's `gap` (the resume point is gone): everything is refetched.
  "$gap",
]);

/** Screens' listeners, one set per message name. */
type LiveListeners = {
  readonly [N in LiveMessageName]: Set<LiveListener<N>>;
};

/** An empty set of listeners for every message screens may listen for. */
function noListeners(): LiveListeners {
  return {
    ban: new Set(),
    "ban.changed": new Set(),
    "policy.published": new Set(),
    "bundle.compiled": new Set(),
    "approval.created": new Set(),
    "approval.decided": new Set(),
    event: new Set(),
    more: new Set(),
    overview: new Set(),
    $gap: new Set(),
  };
}

/** The query keys a live event never makes stale: meta, documents, and the lists that count new rows instead. */
const UNTOUCHED = new Set(["meta", "docs", ...LIVE_COUNTED_LISTS]);

/** Props of {@link LiveProvider}. */
export interface LiveProviderProps {
  /** The scope on screen; `null` for none. */
  scope: string | null;
  /** The app. */
  children: ReactNode;
}

/** See the module's description. */
export function LiveProvider({ scope, children }: LiveProviderProps) {
  const api = useSecurityClient();
  const queryClient = useQueryClient();
  const options = use(LiveOptionsContext);
  const can = useCanFn();
  // Screens' listeners, and the extra topics they want while mounted.
  const listeners = useRef(noListeners());
  // Per topic, up to where its messages are applied, across streams (gate.ts).
  const marks = useRef(new Map<string, { epoch: string; seq: number }>());
  // Where the last stream was when it closed: the next one resumes there.
  const cursor = useRef("");
  // How many mounted screens want each extra topic (PR-U2 adds `overview`).
  const [wanted, setWanted] = useState<ReadonlyMap<LiveTopicKind, number>>(
    () => new Map(),
  );
  const feed = useMemo<LiveFeed>(
    () => ({
      listen: (name, listener) => {
        const set = listeners.current[name];
        set.add(listener);
        return () => set.delete(listener);
      },
      want: (kind) => {
        setWanted((current) =>
          new Map(current).set(kind, (current.get(kind) ?? 0) + 1),
        );
        return () =>
          setWanted((current) => {
            const next = new Map(current);
            const left = (next.get(kind) ?? 1) - 1;
            if (left <= 0) next.delete(kind);
            else next.set(kind, left);
            return next;
          });
      },
    }),
    [],
  );
  const topics = useMemo(
    () =>
      scope === null
        ? []
        : [
            ...(can("bans:read") ? [`bans:${scope}`] : []),
            ...(can("policy:read") ? [`policy:${scope}`] : []),
            ...(can("analytics:read")
              ? LIVE_TOPIC_KINDS.filter((kind) => wanted.has(kind)).map(
                  (kind) => `${kind}:${scope}`,
                )
              : []),
          ],
    [scope, can, wanted],
  );
  // A covered page (the idle timeout) holds no stream; uncovered, a new one opens.
  const covered = useIdleCovered();
  const disabled = options?.disabled === true || topics.length === 0 || covered;
  const key = topics.join(",");
  // The state of the stream for `key`: a new topic set reads "connecting" until its stream says otherwise.
  const [status, setStatus] = useState<LiveStatus & { key: string }>({
    key: "",
    state: "connecting",
    detail: null,
  });

  useEffect(() => {
    if (disabled) return;
    let connected = false;
    const set = (state: LiveState, detail: string | null = null) =>
      setStatus({ key, state, detail });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const invalidate = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void queryClient.invalidateQueries({
          predicate: (query) => !UNTOUCHED.has(String(query.queryKey[0])),
        });
      }, LIVE_INVALIDATION_DELAY_MS);
    };
    /** Follows each connection's outcome into the status. */
    const watch: ClientMiddleware = async (_ctx, next) => {
      if (connected) set("reconnecting");
      let response: Response;
      try {
        response = await next();
      } catch (error) {
        set(
          "reconnecting",
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      }
      if (response.ok) {
        connected = true;
        set("live");
      } else if (response.status === 401 || response.status === 403) {
        set(
          "refused",
          getText(LIVE_TEXT)("answered", { status: response.status }),
        );
      } else {
        // A 429 or a 5xx: @bunnery/client's `sse` waits and reconnects.
        set(
          "reconnecting",
          getText(LIVE_TEXT)("answered", { status: response.status }),
        );
      }
      return response;
    };
    /** Opens a stream for `key`, resuming after `lastEventId` when given; returns it with its closer. */
    const open = (lastEventId?: string) => {
      const keyTopics = key.split(",");
      keepMarks(marks.current, keyTopics);
      const gate: LiveGate = liveGate(
        marks.current,
        keyTopics,
        lastEventId !== undefined && lastEventId !== "",
      );
      const stream = sse(api.client, "GET /live", {
        query: { topics: keyTopics },
        reconnect: { initialMs: 1_000, maxMs: 30_000 },
        fatalStatuses: [401, 403],
        validate: false,
        middleware: [watch],
        ...(lastEventId === undefined || lastEventId === ""
          ? {}
          : { lastEventId }),
      });
      /** Hands a message to the screens' listeners (and invalidates for a change). */
      const dispatch = <N extends LiveMessageName>(
        name: N,
        data: LiveData<N>,
      ) => {
        if (CHANGES.has(name)) invalidate();
        for (const listener of listeners.current[name]) {
          try {
            listener(data);
          } catch {
            // A screen's listener never breaks the stream.
          }
        }
      };
      /** A message through the gate, then to the screens. */
      const relay = <N extends Exclude<LiveMessageName, "$gap">>(
        name: N,
        data: LiveData<N>,
      ) => gate.message(data, () => dispatch(name, data));
      const offs = [
        stream.on("subscribed", (data) => gate.subscribed(data)),
        stream.on("$gap", (data) => {
          gate.gap(data);
          dispatch("$gap", data);
        }),
        stream.on("ban", (data) => relay("ban", data)),
        stream.on("ban.changed", (data) => relay("ban.changed", data)),
        stream.on("policy.published", (data) =>
          relay("policy.published", data),
        ),
        stream.on("bundle.compiled", (data) => relay("bundle.compiled", data)),
        stream.on("approval.created", (data) =>
          relay("approval.created", data),
        ),
        stream.on("approval.decided", (data) =>
          relay("approval.decided", data),
        ),
        stream.on("event", (data) => relay("event", data)),
        stream.on("more", (data) => relay("more", data)),
        stream.on("overview", (data) => relay("overview", data)),
      ];
      // A stream closed here (a hidden page, an unmount) ends cleanly; a
      // refusal (a 401 or 403) rejects.
      stream.closed.catch(() => set("refused"));
      return {
        stream,
        /** Where the stream is: its last event id, else where it subscribed. */
        at: () => stream.lastEventId || gate.subscribedAt(),
        close: () => {
          for (const off of offs) off();
          stream.close();
        },
      };
    };
    // A new topic set resumes where the last stream was (#963).
    let current: ReturnType<typeof open> | undefined = open(cursor.current);
    // Hidden: give the stream back now, synchronously, before the browser
    // freezes the page (a React update would not run first).
    const hide = () => {
      if (current === undefined) return;
      cursor.current = current.at();
      current.close();
      current = undefined;
      connected = false;
      set("connecting");
    };
    const show = (event: PageTransitionEvent) => {
      if (!event.persisted || current !== undefined) return;
      current = open(cursor.current);
    };
    addEventListener("pagehide", hide);
    addEventListener("pageshow", show);
    return () => {
      removeEventListener("pagehide", hide);
      removeEventListener("pageshow", show);
      if (current !== undefined) cursor.current = current.at();
      current?.close();
      current = undefined;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [api, queryClient, key, disabled]);

  const shown = useMemo<LiveStatus>(
    () =>
      disabled
        ? { state: "off", detail: null }
        : status.key === key
          ? { state: status.state, detail: status.detail }
          : { state: "connecting", detail: null },
    [disabled, status, key],
  );
  return (
    <LiveFeedContext value={feed}>
      <LiveStatusContext value={shown}>{children}</LiveStatusContext>
    </LiveFeedContext>
  );
}
