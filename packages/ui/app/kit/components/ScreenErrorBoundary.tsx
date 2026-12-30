import type { QueryClient } from "@tanstack/react-query";
import type { ErrorInfo, ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { readError } from "@bunnery/contract";
import { Component } from "react";
import { Button } from "./Button";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** What a screen that threw while drawing says. */
const SCREEN_ERROR_TEXT = defineMessages("kit.screenError", {
  /** The heading. */
  title: "This screen failed to show",
  /** What happened, and what still works. */
  description:
    "Something went wrong while drawing it. The rest of the app still works: reload the screen, or pick another one.",
  /** In place of the error's message, when it has none. */
  unknown: "Unknown error",
  /** The button that draws the screen again. */
  reload: "Reload this screen",
});

/** Props of {@link ScreenFailed}. */
interface ScreenFailedProps {
  /** What the screen threw, or `null` when it threw `null` or `undefined`. */
  error: Error | null;
  /** Draws the screen again. */
  onReload: () => void;
}

/** The boundary's failure view: a function component, so it reads the locale's text. */
function ScreenFailed({ error, onReload }: ScreenFailedProps) {
  const t = useText(SCREEN_ERROR_TEXT);
  const message = error === null ? t("unknown") : error.message;
  return (
    <div
      className="screen screen-error"
      data-testid="screen-error"
    >
      <div
        className="error-view"
        role="alert"
      >
        <h1 className="error-view-title">{t("title")}</h1>
        <p className="error-view-detail">{t("description")}</p>
        <p className="error-view-meta">
          <code>{message}</code>
        </p>
        <Button
          variant="primary"
          onClick={onReload}
        >
          {t("reload")}
        </Button>
      </div>
    </div>
  );
}

/** Props of {@link ScreenErrorBoundary}. */
export interface ScreenErrorBoundaryProps {
  /** The screen. */
  children: ReactNode;
  /** When this changes (the location), a failed screen is tried again: navigating away from a crash recovers without a click. */
  resetKey?: string;
  /** Called with each crash, e.g. to log it. Defaults to nothing (React already reports it in development). */
  onError?: (error: Error, info: ErrorInfo) => void;
}

/** Props of the kit's {@link ScreenErrorBoundary}: a UI's, plus how it resets a screen's queries. */
export interface KitScreenErrorBoundaryProps extends ScreenErrorBoundaryProps {
  /**
   * Resets the cached answers a crashed screen read, before "Reload this
   * screen" mounts it again: the UI's `resetScreenQueries`
   * (`app/<ui>/queryClient.ts`), which its binding passes.
   */
  resetQueries: (queryClient: QueryClient) => Promise<void>;
}

/** State of {@link ScreenErrorBoundary}. */
interface ScreenErrorBoundaryState {
  /** What the screen threw while rendering (a thrown non-error wrapped in one), or `null` while it renders fine or when it threw `null` or `undefined`. */
  error: Error | null;
  /** Whether the screen failed ({@link ScreenErrorBoundaryState.error} is `null` for a thrown `null`). */
  failed: boolean;
  /** Bumped by "Reload this screen", remounting the screen with fresh state. */
  attempt: number;
  /** The `resetKey` the failure happened under. */
  failedKey: string | undefined;
}

/**
 * Catches a routed screen's render crash so the app around it survives: the
 * header, nav and live status stay, and the screen's place shows what
 * failed with a "Reload this screen" button that mounts it afresh and
 * re-reads its data: the cached answers it read are reset first (the UI's
 * `resetQueries`; the jobs UI keeps `/meta` and the permissions), so a
 * crash caused by a bad answer recovers once the host answers well. A lazy
 * screen whose chunk failed to load is retried the same way (see
 * `screens/lazy.tsx`).
 *
 * The app's queries do not throw into it (no `throwOnError`, no suspense
 * queries: a failed read renders the screen's own error view), so there is
 * no `QueryErrorResetBoundary` to reset.
 */
export class ScreenErrorBoundary extends Component<
  KitScreenErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  static override contextType = QueryClientContext;

  /** The app's query client, when a `QueryClientProvider` is above (none in some tests). */
  declare context: QueryClient | undefined;

  override state: ScreenErrorBoundaryState = {
    error: null,
    failed: false,
    attempt: 0,
    failedKey: undefined,
  };

  // React passes whatever the screen threw: an `Error` as its types say,
  // or, from code that throws something else, any value.
  static getDerivedStateFromError(
    error: Error | null | undefined,
  ): Partial<ScreenErrorBoundaryState> {
    return {
      error: error === null || error === undefined ? null : readError(error),
      failed: true,
    };
  }

  static getDerivedStateFromProps(
    props: ScreenErrorBoundaryProps,
    state: ScreenErrorBoundaryState,
  ): Partial<ScreenErrorBoundaryState> | null {
    // Remember where it failed; a new location clears the failure.
    if (state.failed && state.failedKey === undefined) {
      return { failedKey: props.resetKey ?? "" };
    }
    if (state.failed && state.failedKey !== (props.resetKey ?? "")) {
      return {
        error: null,
        failed: false,
        failedKey: undefined,
        attempt: state.attempt + 1,
      };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(readError(error), info);
  }

  /** Resets the screen's cached answers, then mounts it again. */
  private readonly reload = () => {
    if (this.context) {
      void this.props.resetQueries(this.context);
    }
    this.setState((state) => ({
      error: null,
      failed: false,
      failedKey: undefined,
      attempt: state.attempt + 1,
    }));
  };

  override render(): ReactNode {
    const { error, failed, attempt } = this.state;
    if (!failed) {
      return <ScreenAttempt key={attempt}>{this.props.children}</ScreenAttempt>;
    }
    return (
      <ScreenFailed
        error={error}
        onReload={this.reload}
      />
    );
  }
}

/** A keyed wrapper: a new key remounts the screen with fresh state. */
function ScreenAttempt({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
