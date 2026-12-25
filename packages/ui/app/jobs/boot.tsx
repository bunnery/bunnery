import type { Root } from "react-dom/client";
import type { JobsUiConfig } from "../../lib/jobs/browser/config.ts";
import type { ApiClientOptions } from "./api/client";
import type { LiveOptions } from "./live";
import { StrictMode } from "react";
import { I18nProvider } from "../kit/i18n/provider";
import { LOCALE_LOADERS } from "./locales.gen";
import { createRoot } from "react-dom/client";
import { createApiClient } from "./api/client";
import { App } from "./App";
import { readUiConfig } from "./config";
import { LiveOptionsContext } from "./live";
import { AppProviders } from "./providers";
import { createQueryClient } from "./queryClient";
import { applyLayout } from "../kit/layout";
import { applyTheme, initialTheme, LOCALE_STORAGE_KEY } from "./theme";
import { brandedTitle } from "../../lib/kit/browser/brand.ts";
import { servedEncryptor, servedFetch } from "../kit/servedEncryptor";

/** Options of {@link boot}. */
export interface BootOptions {
  /** The document to read the config from and render into. Defaults to `document`. */
  doc?: Document;
  /** Passed to the API client (tests inject `fetch`). */
  client?: ApiClientOptions;
  /** Retry failed reads. Defaults to `true`; tests pass `false`. */
  retry?: boolean;
  /** Live-socket options (tests pass `{ disabled: true }` or a fake socket). Defaults to none. */
  live?: LiveOptions;
}

/** What {@link boot} started. */
export interface BootResult {
  /** The config it read. */
  config: JobsUiConfig;
  /** The React root; `unmount()` tears the app down. */
  root: Root;
}

/**
 * Starts the app: reads the injected config, applies the theme and layout, and renders
 * into `#root`. A missing or malformed config renders a plain message
 * instead (there is no API to talk to without it) and rethrows.
 */
export function boot(options: BootOptions = {}): BootResult {
  const doc = options.doc ?? document;
  const container = doc.getElementById("root");
  if (!container) {
    throw new Error("The page has no #root element.");
  }
  let config: JobsUiConfig;
  try {
    config = readUiConfig(doc);
  } catch (error) {
    container.textContent = `The jobs UI could not start: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }
  applyTheme(initialTheme(config.theme), doc.documentElement);
  applyLayout(config.layout, doc.documentElement);
  doc.title = brandedTitle(config.title, config.brand);

  // With `encryption`, the API's requests and the live socket are encrypted.
  const encryptor = servedEncryptor(config.encryption);
  const client = createApiClient(
    config,
    encryptor === undefined
      ? options.client
      : {
          ...options.client,
          fetch: servedFetch(encryptor, options.client?.fetch),
        },
  );
  const live: LiveOptions | null =
    encryptor === undefined
      ? (options.live ?? null)
      : { ...options.live, encryptor };
  const queryClient = createQueryClient({ retry: options.retry });
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <I18nProvider
        config={config.i18n}
        builtIn={LOCALE_LOADERS}
        storageKey={LOCALE_STORAGE_KEY}
      >
        <LiveOptionsContext value={live}>
          <AppProviders
            config={config}
            client={client}
            queryClient={queryClient}
          >
            <App />
          </AppProviders>
        </LiveOptionsContext>
      </I18nProvider>
    </StrictMode>,
  );
  return { config, root };
}
