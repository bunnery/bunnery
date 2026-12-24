/**
 * `@bunnery/ui/security/embed`'s types: the security UI as a React
 * component for a host's own React 19 app, rendered by the host's React
 * rather than a bundled copy (bunnery/bunnery#1225). The runtime is the TSX
 * source `app/security/embed.ts`, which the host's bundler builds; this file
 * only declares it. It needs the optional peers `react`, `react-dom`,
 * `@tanstack/react-query`, `@bunnery/client` and `@bunnery/security`, which
 * the app's source imports; no other entry needs them all. Link
 * `@bunnery/ui/security/mount.css` for its screens, as for the mount.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { SecurityMountOptions } from "./mount";

/**
 * What {@link SecurityConsole} takes: the mount's options
 * ({@link SecurityMountOptions}), and `location` for a host whose router owns
 * history. `apiBase`, `basePath`, the transport (`fetch`, `headers`,
 * `credentials`, `encryptor`, `csrfHeader`), `shell`, `layout`, `title`,
 * `breakGlass`, `idleText`, `docs`, `live`, `unauthorized` and `queryClient`, and the
 * language's `fallbackLocale`, `locales` and `messages`, are read once,
 * when it mounts (give it a new `key` to change them); `theme`,
 * `themeSource`, `location` and the callbacks (`localeSource` among them)
 * are read on each render, and a new `locale` switches the language as a
 * mount's `setLocale()` does. The app renders inside the kit's language
 * provider.
 */
export interface SecurityConsoleProps extends SecurityMountOptions {
  /**
   * The full path the host's router is at (`location.pathname`, with or
   * without the query), read with `onNavigate`: the console shows it on
   * each render where it changed, as the mount's `navigate()` would. A path
   * without a query keeps the query the console put in the URL (a filter).
   * Ignored without `onNavigate`, when the console moves the page's own
   * history. Default: the page's address when it mounts.
   */
  location?: string;
  /**
   * The host app's own TanStack Query client, from its
   * `QueryClientProvider`: the console's queries and mutations then live in
   * its caches (its devtools and persister see them) under keys of their
   * own, never mixed with the host's, and with the console's own retries and
   * stale times. Whatever the console does to all of its queries (a reset
   * when another person signs in, the cache emptied when it unmounts)
   * touches its own alone, and the host's client is never cleared or
   * closed. Read once, when it mounts. Default: a client of its own.
   */
  queryClient?: QueryClient;
}

/**
 * The security UI, rendered by the host's React where the host places it:
 * in a `<div data-bun-ui="security">` that `mount.css` styles, with its own
 * router and query cache (or its share of the host's `queryClient`). Without `onNavigate` it moves the page's history
 * (`pushState`); with it, it hands each navigation to `onNavigate` and
 * follows `location`. Outside `basePath` it renders its root and nothing in
 * it. Unmounting it closes everything it opened: its requests, live stream,
 * timers and listeners.
 *
 * @throws A `TypeError` when it first renders, for a missing `apiBase` or `basePath`, a bad `fetch`, `encryptor` or `queryClient`, or a bad `idleText`.
 */
export declare function SecurityConsole(props: SecurityConsoleProps): ReactNode;

export type { SecurityIdleText, SecurityUiConfig } from "./browser/config";
export type { SecurityMountOptions } from "./mount";
export type {
  HostColorScheme,
  MountLayoutOptions,
  MountOptions,
  MountTheme,
  UiShell,
} from "../kit/browser/mount";
export type { UiUnauthorized } from "../kit/browser/unauthorized";
