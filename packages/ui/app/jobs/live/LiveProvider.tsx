import type { ReactNode } from "react";
import type { LiveContextValue, LiveOptions } from "./context";
import { use, useEffect, useMemo } from "react";
import { useUiConfig } from "../context";
import { useUnauthorizedRedirect } from "@bunnery/ui/docs/embed/unauthorized";
import { useCan, useMeta } from "../meta/hooks";
import { LiveClient, liveSocketUrl } from "./client";
import { LiveContext, LiveOptionsContext, LOCAL_EVENTS_NOTE } from "./context";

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
 * with the reason. The client is built during render (it has no side
 * effects) and started and stopped in an effect, so StrictMode's
 * mount–unmount–mount stops it and starts it again.
 *
 * A page the browser hides (`pagehide`) stops the client at once, so a page
 * kept in the back/forward cache does not hold one of the API's connections
 * until the browser evicts it (#959). Stopping keeps the holders and where
 * the stream was, so the same page restored from that cache (a `pageshow`
 * with `persisted`) starts it again, re-subscribing the held channels and
 * resuming after the last event it saw. A client already stopped or refused
 * when the page was hidden is left as it was.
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
      ? liveSocketUrl(
          { path: websocket.path, port: websocket.port ?? null },
          config.apiBase,
          globalThis.location?.href ?? "http://localhost/",
        )
      : null;
  const heartbeatMs = websocket?.heartbeatMs;

  const client = useMemo(() => {
    if (url === null) {
      return null;
    }
    const { disabled: _disabled, ...overrides } = source ?? {};
    return new LiveClient({
      ...(heartbeatMs === undefined ? {} : { heartbeatMs }),
      ...(unauthorized.enabled
        ? { onAuthFailure: (status) => unauthorized.report(status) }
        : {}),
      ...overrides,
      url,
    });
  }, [url, heartbeatMs, source, unauthorized]);

  useEffect(() => {
    if (!client) {
      return;
    }
    client.start();
    // Stopped by `pagehide`, so `pageshow` starts it again; stopped
    // synchronously, since the page may be frozen before React renders again.
    let hidden = false;
    const hide = () => {
      const { state } = client.getSnapshot();
      if (state === "off" || state === "refused") {
        return;
      }
      hidden = true;
      client.stop();
    };
    const show = (event: PageTransitionEvent) => {
      if (!event.persisted || !hidden) {
        return;
      }
      hidden = false;
      client.start();
    };
    addEventListener("pagehide", hide);
    addEventListener("pageshow", show);
    return () => {
      removeEventListener("pagehide", hide);
      removeEventListener("pageshow", show);
      client.stop();
    };
  }, [client]);

  const value = useMemo(
    (): LiveContextValue => ({
      client,
      offDetail: client ? null : offDetail,
      liveNote: meta.events === "local" ? LOCAL_EVENTS_NOTE : null,
      events: meta.events,
      publishing: meta.publishing,
    }),
    [client, offDetail, meta.events, meta.publishing],
  );

  return <LiveContext value={value}>{children}</LiveContext>;
}
