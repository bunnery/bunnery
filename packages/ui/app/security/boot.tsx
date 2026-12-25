/**
 * Starts the security app: reads the config, applies theme and layout,
 * renders; on the step-up page, that page alone (#937).
 */
import type { Root } from "react-dom/client";
import type { SecurityUiConfig } from "../../lib/security/browser/config.ts";
import type { SecurityClientOptions } from "./api/client";
import type { LiveOptions } from "./live/context";
import { StrictMode } from "react";
import { I18nProvider } from "../kit/i18n/provider";
import { LOCALE_LOADERS } from "./locales.gen";
import { createRoot } from "react-dom/client";
import { applyLayout } from "../kit/layout";
import { createSecurityClient } from "./api/client";
import { App } from "./App";
import { readUiConfig } from "./config";
import { LiveOptionsContext } from "./live/context";
import { AppProviders } from "./providers";
import { createQueryClient } from "./queryClient";
import { breakGlassStore } from "./session/breakGlass";
import { applyTheme, initialTheme, LOCALE_STORAGE_KEY } from "./theme";
import { brandedTitle } from "../../lib/kit/browser/brand.ts";
import { servedEncryptor, servedFetch } from "../kit/servedEncryptor";
import { getText } from "../kit/i18n";
import { BOOT_TEXT } from "./bootText";

/** Options of {@link boot} (tests inject these). */
export interface BootOptions {
  /** The document. Default `document`. */
  doc?: Document;
  /** The client's options (tests inject `fetch`). */
  client?: SecurityClientOptions;
  /** Retry failed reads. Default `true`. */
  retry?: boolean;
  /** The live stream's options. */
  live?: LiveOptions;
  /** Where the break-glass session is kept. Default `sessionStorage`. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

/** What {@link boot} started. */
export interface BootResult {
  /** The config read. */
  config: SecurityUiConfig;
  /** The React root. */
  root: Root;
}

/** The session storage, when the browser lets the page have it. */
function sessionStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Whether `doc` is the step-up page (`page`, with or without a trailing slash). */
export function isStepUpPage(page: string, doc: Document): boolean {
  const path = (doc.defaultView?.location.pathname ?? "").replace(/\/+$/, "");
  return path === page;
}

/** See the module's description. */
export function boot(options: BootOptions = {}): BootResult {
  const doc = options.doc ?? document;
  const container = doc.getElementById("root");
  if (!container) throw new Error("The page has no #root element.");
  let config: SecurityUiConfig;
  try {
    config = readUiConfig(doc);
  } catch (error) {
    container.textContent = getText(BOOT_TEXT)("failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  applyTheme(initialTheme(config.theme), doc.documentElement);
  applyLayout(config.layout, doc.documentElement);
  doc.title = brandedTitle(config.title, config.brand);
  // With `encryption`, every request to the API is encrypted, the step-up
  // page's too.
  const encryptor = servedEncryptor(config.encryption);
  const clientOptions: SecurityClientOptions | undefined =
    encryptor === undefined
      ? options.client
      : {
          ...options.client,
          fetch: servedFetch(encryptor, options.client?.fetch),
        };
  const stepUp = config.stepUp;
  if (stepUp !== null && isStepUpPage(stepUp.page, doc)) {
    // The step-up page alone, from its own chunk: no frame, no `/meta`, no
    // live stream (#937).
    const root = createRoot(container);
    import("./screens/stepUp/render")
      .then(({ renderStepUpPage }) => {
        renderStepUpPage(root, config, stepUp, doc, clientOptions?.fetch);
      })
      .catch((error: unknown) => {
        container.textContent = getText(BOOT_TEXT)("stepUpFailed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return { config, root };
  }
  const client = createSecurityClient(
    config,
    breakGlassStore(
      options.storage === undefined ? sessionStore() : options.storage,
    ),
    clientOptions,
  );
  const queryClient = createQueryClient({ retry: options.retry });
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <I18nProvider
        config={config.i18n}
        builtIn={LOCALE_LOADERS}
        storageKey={LOCALE_STORAGE_KEY}
      >
        <LiveOptionsContext value={options.live ?? null}>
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
