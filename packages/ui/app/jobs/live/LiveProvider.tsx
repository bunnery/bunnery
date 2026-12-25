import type { JobsLive } from "@bunnery/jobs/api/contract";
import type { ReactNode } from "react";
import type { LiveContextValue, LiveOptions } from "./context";
import { jobsLiveUrl } from "@bunnery/jobs/api/contract";
import { use, useEffect, useMemo, useState } from "react";
import { useUiConfig } from "../context";
import { useUnauthorizedRedirect } from "@bunnery/ui/docs/embed/unauthorized";
import { useCan, useMeta } from "../meta/hooks";
import {
  jobsLiveOptions,
  LiveContext,
  LiveOptionsContext,
  LOCAL_EVENTS_NOTE,
} from "./context";

/** Props of {@link LiveProvider}. */
export interface LiveProviderProps {
  /** The app. */
  children: ReactNode;
  /** Client overrides (socket constructor, timers), or `disabled`. Defaults to {@link LiveOptionsContext}'s, else none. */
  options?: LiveOptions;
}

/**
 * Owns the one socket for the app (inside MetaProvider and the query client).
 *
 * A client is created when the UI manages anything (`sections.manage`: a
 * docs-only UI has no live screen), the API has a socket (`meta.websocket`),
 * encrypted when the host gave an `encryptor` (`meta.websocket.encrypted`:
 * a console that encrypts never connects in plain text), the caller may
 * connect (`events.connect`), and nothing rules events out
 * (`events: "local"` with `publishing: false`); otherwise the status is `"off"`
 * with the reason. The connection (`connectJobsLive()`, which connects at
 * once) is made in an effect and closed in its cleanup, so StrictMode's
 * mount–unmount–mount closes one and makes another; until it exists the
 * status is `"connecting"`. The client's code is loaded then, on demand
 * (`./connect`), so the page's first script carries none of it.
 *
 * A page the browser hides (`pagehide`) stops the client at once, so a page
 * kept in the back/forward cache does not hold one of the API's connections
 * until the browser evicts it (#959). Closing keeps the subscriptions and
 * where the stream was, so the same page restored from that cache (a
 * `pageshow` with `persisted`) opens it again, re-subscribing the held
 * channels and resuming after the last event it saw. A connection already
 * closed or refused when the page was hidden is left as it was.
 */
export function LiveProvider({ children, options }: LiveProviderProps) {
  const meta = useMeta();
  const config = useUiConfig();
  const canConnect = useCan("events.connect");
  const contextOptions = use(LiveOptionsContext);
  const unauthorized = useUnauthorizedRedirect();
  // Kept as one object: the client is rebuilt only when it changes.
  const source = options ?? contextOptions;
  const disabled = source?.disabled === true;

  const websocket = meta.websocket;
  // With an encryptor the socket is encrypted or not opened: never plain.
  const encrypts = source?.encryptor !== undefined;
  const offDetail = disabled
    ? "Live updates are disabled"
    : !config.sections.manage
      ? "Live updates are off: this UI shows documentation only"
      : !websocket
        ? "The API has no live-events socket"
        : encrypts && websocket.encrypted !== true
          ? "Live updates are off: the API's live-events socket is not encrypted, and this console sends only encrypted messages"
          : !canConnect
            ? "You may not connect to live events (events.connect)"
            : meta.events === "local" && meta.publishing === false
              ? "Nothing publishes events to this API"
              : null;

  const url =
    websocket && offDetail === null
      ? jobsLiveUrl(
          { path: websocket.path, port: websocket.port ?? null },
          config.apiBase,
          globalThis.location?.href ?? "http://localhost/",
        )
      : null;
  const heartbeatMs = websocket?.heartbeatMs;
  const [client, setClient] = useState<JobsLive | null>(null);

  useEffect(() => {
    if (url === null) {
      return;
    }
    const { disabled: _disabled, ...overrides } = source ?? {};
    const options = jobsLiveOptions(
      url,
      {
        ...(heartbeatMs === undefined ? {} : { heartbeatMs }),
        ...overrides,
      },
      unauthorized.enabled
        ? (status) => unauthorized.report(status)
        : undefined,
    );
    // The client is loaded on demand (`./connect`), then connects at once.
    let live: JobsLive | undefined;
    let connect: (() => void) | undefined;
    let ended = false;
    // Closed by `pagehide`, so `pageshow` opens it again; closed
    // synchronously, since the page may be frozen before React renders again.
    let hidden = false;
    const hide = () => {
      if (live === undefined) {
        // Not loaded yet: it connects when the page is shown again.
        hidden = true;
        return;
      }
      const { state } = live.snapshot();
      if (state === "closed" || state === "refused") {
        return;
      }
      hidden = true;
      live.close();
    };
    const show = (event: PageTransitionEvent) => {
      if (!event.persisted || !hidden) {
        return;
      }
      hidden = false;
      if (live) {
        live.open();
      } else {
        connect?.();
      }
    };
    void import("./connect").then(({ connectJobsLive }) => {
      if (ended) {
        return;
      }
      connect = () => {
        live = connectJobsLive(options);
        setClient(live);
      };
      if (!hidden) {
        connect();
      }
    });
    addEventListener("pagehide", hide);
    addEventListener("pageshow", show);
    return () => {
      removeEventListener("pagehide", hide);
      removeEventListener("pageshow", show);
      ended = true;
      const made = live;
      made?.close();
      setClient((current) => (current === made ? null : current));
    };
  }, [url, heartbeatMs, source, unauthorized]);

  // A connection of an earlier `url` is not this one's.
  const current = url === null ? null : client;

  const value = useMemo(
    (): LiveContextValue => ({
      client: current,
      offDetail: current ? null : offDetail,
      liveNote: meta.events === "local" ? LOCAL_EVENTS_NOTE : null,
      events: meta.events,
      publishing: meta.publishing,
    }),
    [current, offDetail, meta.events, meta.publishing],
  );

  return <LiveContext value={value}>{children}</LiveContext>;
}
