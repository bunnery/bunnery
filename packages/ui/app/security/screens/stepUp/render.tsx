/**
 * Renders the step-up page alone (no frame, no `/meta`, no live stream):
 * what `boot()` loads, as a lazy chunk, when the path is the step-up page.
 */
import type { Root } from "react-dom/client";
import type { SecurityUiConfig } from "../../../../lib/security/browser/config.ts";
import { StrictMode } from "react";
import type { StepUpFetch } from "./handler";
import { stepUpClient } from "./handler";
import { StepUpPage } from "./StepUpPage";
import { STEP_UP_TITLE } from "./words";

/** Renders the page into `root` over the handler at `stepUp.endpoint`. */
export function renderStepUpPage(
  root: Root,
  config: SecurityUiConfig,
  stepUp: NonNullable<SecurityUiConfig["stepUp"]>,
  doc: Document,
  fetchImpl?: StepUpFetch,
): void {
  doc.title = `${STEP_UP_TITLE} · ${config.title}`;
  root.render(
    <StrictMode>
      <StepUpPage client={stepUpClient(stepUp.endpoint, fetchImpl)} />
    </StrictMode>,
  );
}
