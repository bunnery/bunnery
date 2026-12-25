/**
 * Catches a page's render error and shows it in the card, with "Try
 * again": the sign-in pages read no cached data, so trying again is
 * rendering the page anew. Moving to another page clears it too.
 */
import type { ErrorInfo, ReactNode } from "react";
import { Component } from "react";
import { Button } from "../../kit/components/Button";
import { useText } from "../../kit/i18n/context";
import { frameText } from "../text/frame";
import { Page } from "./Page";

/** Props of {@link PageErrorBoundary}. */
export interface PageErrorBoundaryProps {
  /** The page. */
  children: ReactNode;
  /** The location: a change clears a failure. */
  resetKey: string;
}

/** State of {@link PageErrorBoundary}. */
interface PageErrorBoundaryState {
  /** Whether the page threw. */
  failed: boolean;
  /** The location the failure happened at. */
  failedKey: string | null;
  /** Bumped by "Try again", re-keying the page. */
  attempt: number;
}

/** The failure, in the card. */
function Crashed({ onRetry }: { onRetry: () => void }) {
  const t = useText(frameText);
  return (
    <Page
      title={t("crashTitle")}
      intro={t("crashBody")}
    >
      <Button
        variant="primary"
        className="auth-submit"
        onClick={onRetry}
      >
        {t("tryAgain")}
      </Button>
    </Page>
  );
}

/** See the module comment. */
export class PageErrorBoundary extends Component<
  PageErrorBoundaryProps,
  PageErrorBoundaryState
> {
  override state: PageErrorBoundaryState = {
    failed: false,
    failedKey: null,
    attempt: 0,
  };

  static getDerivedStateFromError(): Partial<PageErrorBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: PageErrorBoundaryProps,
    state: PageErrorBoundaryState,
  ): Partial<PageErrorBoundaryState> | null {
    if (state.failed && state.failedKey === null) {
      return { failedKey: props.resetKey };
    }
    if (state.failed && state.failedKey !== props.resetKey) {
      return { failed: false, failedKey: null };
    }
    return null;
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("@bunnery/ui/auth: a page failed to render", error, info);
  }

  /** Renders the page anew. */
  retry = (): void => {
    this.setState((state) => ({
      failed: false,
      failedKey: null,
      attempt: state.attempt + 1,
    }));
  };

  override render(): ReactNode {
    if (this.state.failed) return <Crashed onRetry={this.retry} />;
    return (
      <PageAttempt key={this.state.attempt}>{this.props.children}</PageAttempt>
    );
  }
}

/** A keyed wrapper, so "Try again" mounts the page afresh. */
function PageAttempt({ children }: { children: ReactNode }) {
  return children;
}
