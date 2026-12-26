/**
 * Renders the step-up page alone (no frame, no `/meta`, no live stream):
 * what `boot()` loads, as a lazy chunk, when the path is the step-up page.
 */
import type { Root } from "react-dom/client";
import type { SecurityUiConfig } from "../../../../lib/security/browser/config.ts";
import { StrictMode } from "react";
import type { StepUpFetch } from "../../../kit/stepUp/handler";
import { stepUpClient } from "../../../kit/stepUp/handler";
import { StepUpPage } from "../../../kit/stepUp/StepUpPage";
import { STEP_UP_TEXT } from "../../../kit/stepUp/words";
import { brandedTitle } from "../../../../lib/kit/browser/brand.ts";
import { getText } from "../../../kit/i18n";
import { I18nProvider } from "../../../kit/i18n/provider";
import { LOCALE_LOADERS } from "../../locales.gen";
import { LOCALE_STORAGE_KEY } from "../../theme";

/** Renders the page into `root` over the handler at `stepUp.endpoint`. */
export function renderStepUpPage(
  root: Root,
  config: SecurityUiConfig,
  stepUp: NonNullable<SecurityUiConfig["stepUp"]>,
  doc: Document,
  fetchImpl?: StepUpFetch,
): void {
  doc.title = brandedTitle(
    `${getText(STEP_UP_TEXT)("title")} · ${config.title}`,
    config.brand,
  );
  root.render(
    <StrictMode>
      <I18nProvider
        config={config.i18n}
        builtIn={LOCALE_LOADERS}
        storageKey={LOCALE_STORAGE_KEY}
      >
        <StepUpPage client={stepUpClient(stepUp.endpoint, fetchImpl)} />
      </I18nProvider>
    </StrictMode>,
  );
}
