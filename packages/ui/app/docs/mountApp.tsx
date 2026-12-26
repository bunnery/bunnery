/**
 * The docs viewer's mount (embedding.md §2): its config made from a host's
 * {@link DocsMountOptions}, the viewer rendered through the kit's `mountUi`.
 * `mount.tsx` is the entry; tests call {@link mountDocsApp} for its
 * internals.
 */
import type { DocsUiConfig } from "../../lib/docs/browser/config.ts";
import type { DocsMountOptions } from "../../lib/docs/mount.ts";
import type { MountedUi, MountElement } from "../../lib/kit/browser/mount.ts";
import type { DocsSection } from "../../lib/docs/browser/sections";
import { DEFAULT_EXTENSION_PREFIXES } from "../../lib/docs/browser/config.ts";
import {
  resolveMountCsrfHeader,
  resolveMountTheme,
} from "../../lib/kit/browser/mount.ts";
import { resolveMountUnauthorized } from "../../lib/kit/browser/unauthorizedCheck.ts";
import { resolveMountBrand } from "../../lib/kit/browser/brand.ts";
import { InsideBasePath } from "../kit/InsideBasePath";
import { configLayout, mountFetch, mountUi, requireString } from "../kit/mount";
import { DOCS_SECTION_LABELS } from "./layout/sectionLabel";
import { LOCALE_LOADERS } from "./locales.gen";
import { normalizeBasePath } from "../kit/routing";
import { App } from "./App";
import { createQueryClient } from "./queryClient";
import { docsEncryptedFetch } from "./encryptedFetch";

/** What tests pass beside a host's options. */
export interface DocsMountInternals {
  /** Retry failed reads. Default `true`; tests pass `false`. */
  retry?: boolean;
}

/** The viewer's config for a mount. */
export function mountConfig(
  options: DocsMountOptions,
  shell: NonNullable<DocsUiConfig["shell"]>,
): DocsUiConfig {
  const basePath = normalizeBasePath(
    requireString(options, "basePath", "mountDocsUi"),
  );
  return {
    version: 1,
    title: options.title ?? "API docs",
    brand: resolveMountBrand(options.brand, "mountDocsUi"),
    basePath,
    assetsPath: options.assetsPath ?? `${basePath}/assets`,
    documentUrl: requireString(options, "documentUrl", "mountDocsUi"),
    csrfHeader: resolveMountCsrfHeader(options.csrfHeader, "mountDocsUi"),
    extensions: options.extensions ?? DEFAULT_EXTENSION_PREFIXES,
    theme: resolveMountTheme(options.theme ?? "inherit", options.themeSource),
    layout: configLayout(options),
    shell,
    unauthorized: resolveMountUnauthorized(options.unauthorized, "mountDocsUi"),
  };
}

/** {@link mountDocsUi} with the tests' internals. */
export function mountDocsApp(
  element: MountElement,
  options: DocsMountOptions,
  internals: DocsMountInternals = {},
): MountedUi<DocsSection["id"]> {
  const basePath = normalizeBasePath(
    requireString(options, "basePath", "mountDocsUi"),
  );
  requireString(options, "documentUrl", "mountDocsUi");
  // Checked before anything is mounted (`mountConfig` reads them again).
  resolveMountBrand(options.brand, "mountDocsUi");
  resolveMountCsrfHeader(options.csrfHeader, "mountDocsUi");
  const redirect = resolveMountUnauthorized(
    options.unauthorized,
    "mountDocsUi",
  );
  return mountUi<DocsSection["id"]>({
    sectionLabels: DOCS_SECTION_LABELS,
    ui: "docs",
    locales: LOCALE_LOADERS,
    english: () => import("../../lib/docs/english.gen.json"),
    element,
    basePath,
    options,
    unauthorizedStatuses: redirect?.statuses,
    render: ({ fetch, history, unauthorized, shell }) => {
      const queryClient = createQueryClient({ retry: internals.retry });
      return {
        node: (
          <App
            config={mountConfig(options, shell)}
            queryClient={queryClient}
            fetch={
              options.encryptor === undefined
                ? fetch
                : // With the host's encryptor: the document and the marked
                  // operations' try-its encrypted, the others plain.
                  docsEncryptedFetch({
                    encrypted: fetch,
                    plain: mountFetch({ ...options, encryptor: undefined }),
                    own: null,
                  })
            }
            history={history}
            unauthorized={unauthorized}
            guard={InsideBasePath}
          />
        ),
        dispose: () => {
          void queryClient.cancelQueries();
          queryClient.clear();
        },
      };
    },
  });
}
