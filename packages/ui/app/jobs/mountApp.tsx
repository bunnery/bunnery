/**
 * The jobs UI's mount (embedding.md §2) and host-React embed
 * (`./embed.tsx`, bunnery/bunnery#1225): its config made from a host's
 * {@link JobsMountOptions}, and one app tree ({@link jobsAppRender}) that
 * the kit's `mountUi` renders for the mount and its `EmbeddedUi` for the
 * embed, so the two cannot drift. `mount.tsx` is the entry that exports
 * {@link mountJobsUi}; tests call {@link mountJobsApp} for its internals (a
 * fake socket, no retries). A host's `encryptor` encrypts the API's requests
 * (the kit's `fetch`) and the live socket (`LiveOptions.encryptor`).
 */
import type { QueryClient } from "@tanstack/react-query";
import type { MountSetup } from "../kit/mount";
import type { JobsUiConfig } from "../../lib/jobs/browser/config.ts";
import type { JobsMountOptions } from "../../lib/jobs/mount.ts";
import type { MountedUi, MountElement } from "../../lib/kit/browser/mount.ts";
import type { JobsSectionId } from "../../lib/jobs/browser/sections";
import type { LiveOptions } from "./live";
import {
  resolveMountCsrfHeader,
  resolveMountTheme,
} from "../../lib/kit/browser/mount.ts";
import { resolveMountUnauthorized } from "../../lib/kit/browser/unauthorizedCheck.ts";
import { resolveMountBrand } from "../../lib/kit/browser/brand.ts";
import { InsideBasePath } from "../kit/InsideBasePath";
import { configLayout, mountUi, requireString } from "../kit/mount";
import { JOBS_SECTION_LABELS } from "./layout/sectionLabel";
import { LOCALE_LOADERS } from "./locales.gen";
import { normalizeBasePath } from "../kit/routing";
import { createApiClient } from "./api/client";
import { App } from "./App";
import { LiveOptionsContext } from "./live";
import { AppProviders } from "./providers";
import { createQueryClient } from "./queryClient";

/** What tests pass beside a host's options. */
export interface JobsMountInternals {
  /** The live socket's options (tests pass `{ disabled: true }` or a fake). Default: the page's `WebSocket`. */
  live?: LiveOptions;
  /** Retry failed reads. Default `true`; tests pass `false`. */
  retry?: boolean;
  /** Hand the UI the host's client itself rather than a view of it: the negative control of the tests that show the view keeps to its own. */
  unfilteredHost?: boolean;
}

/**
 * Checks a host's options before anything is mounted, as `fn` (the mount
 * function's or the embed component's name) in its `TypeError`s; returns
 * the normalized `basePath`.
 */
export function checkJobsOptions(
  options: JobsMountOptions,
  fn: string,
): string {
  const basePath = normalizeBasePath(requireString(options, "basePath", fn));
  requireString(options, "apiBase", fn);
  // Checked before anything is mounted (`mountConfig` reads them again).
  resolveMountBrand(options.brand, fn);
  resolveMountCsrfHeader(options.csrfHeader, fn);
  resolveMountUnauthorized(options.unauthorized, fn);
  return basePath;
}

/** The app's config for a mount (or an embed, `fn` naming it in errors). */
export function mountConfig(
  options: JobsMountOptions,
  shell: JobsUiConfig["shell"],
  fn = "mountJobsUi",
): JobsUiConfig {
  const basePath = normalizeBasePath(requireString(options, "basePath", fn));
  return {
    version: 1,
    title: options.title ?? "Jobs",
    brand: resolveMountBrand(options.brand, fn),
    basePath,
    assetsPath: options.assetsPath ?? `${basePath}/assets`,
    apiBase: requireString(options, "apiBase", fn).replace(/\/+$/, ""),
    csrfHeader: resolveMountCsrfHeader(options.csrfHeader, fn),
    websocket: options.websocket ?? null,
    docs: options.docs ?? null,
    // Key by key: a host's `{ manage: undefined }` is the default, not off.
    sections: {
      manage: options.sections?.manage ?? true,
      docs: options.sections?.docs ?? true,
      summoning: options.sections?.summoning ?? true,
      overview: options.sections?.overview ?? true,
      queues: options.sections?.queues ?? true,
      workers: options.sections?.workers ?? true,
      providers: options.sections?.providers ?? true,
      runners: options.sections?.runners ?? true,
      events: options.sections?.events ?? true,
    },
    theme: resolveMountTheme(options.theme ?? "inherit", options.themeSource),
    layout: configLayout(options),
    shell,
    unauthorized: resolveMountUnauthorized(options.unauthorized, fn),
  };
}

/**
 * The jobs app's tree for a host's options: what the mount and the embed
 * both render, from the kit's context (the `fetch`, the host's `encryptor`
 * for the live socket too, the history, the shell, `onUnauthorized`);
 * `dispose` empties its query cache. With the
 * embed's `host` client, the UI's queries live in the host's caches, and
 * `dispose` removes the UI's own and leaves the host's.
 */
export function jobsAppRender(
  options: JobsMountOptions,
  internals: JobsMountInternals = {},
  fn = "mountJobsUi",
  host?: QueryClient,
): MountSetup["render"] {
  return ({ fetch, encryptor, history, unauthorized, shell }) => {
    const config = mountConfig(options, shell, fn);
    const client = createApiClient(config, { fetch });
    const queryClient =
      host !== undefined && internals.unfilteredHost === true
        ? host
        : createQueryClient({ retry: internals.retry, host });
    // The host's encryptor encrypts the live socket too.
    const live: LiveOptions | null =
      encryptor === undefined
        ? (internals.live ?? null)
        : { ...internals.live, encryptor };
    return {
      node: (
        <LiveOptionsContext value={live}>
          <AppProviders
            config={config}
            client={client}
            queryClient={queryClient}
            history={history}
            unauthorized={unauthorized}
          >
            <InsideBasePath>
              <App />
            </InsideBasePath>
          </AppProviders>
        </LiveOptionsContext>
      ),
      dispose: () => {
        void queryClient.cancelQueries();
        queryClient.clear();
      },
    };
  };
}

/** {@link mountJobsUi} with the tests' internals. */
export function mountJobsApp(
  element: MountElement,
  options: JobsMountOptions,
  internals: JobsMountInternals = {},
): MountedUi<JobsSectionId> {
  const basePath = checkJobsOptions(options, "mountJobsUi");
  const redirect = resolveMountUnauthorized(
    options.unauthorized,
    "mountJobsUi",
  );
  return mountUi<JobsSectionId>({
    sectionLabels: JOBS_SECTION_LABELS,
    ui: "jobs",
    locales: LOCALE_LOADERS,
    english: () => import("../../lib/jobs/english.gen.json"),
    element,
    basePath,
    options,
    unauthorizedStatuses: redirect?.statuses,
    render: jobsAppRender(options, internals),
  });
}
