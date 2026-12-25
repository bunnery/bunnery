/**
 * An analytics panel's frame (PR-U2): a card with its title, and its read's
 * state: a spinner while loading, the error (with a retry) when it failed,
 * "not recorded here" when the deployment does not keep it (a 404).
 * Unframed, it draws no card: the content stands alone under the title as
 * an accessible name (the headline's figure strip).
 */
import type { ReactNode } from "react";
import { Card } from "../../kit/components/Card";
import { Spinner } from "../../kit/components/Spinner";
import { useText } from "../../kit/i18n";
import { isApiError } from "../api/errors";
import { ErrorView } from "../components/ErrorView";
import { ANALYTICS_PANEL_TEXT } from "./panelText";

/** A read's state, as `useQuery` reports it. */
export interface PanelState {
  /** Still loading. */
  readonly isPending: boolean;
  /** Its error, if it failed. */
  readonly error: unknown;
  /** Retries. */
  readonly refetch: () => unknown;
}

/** Props of {@link Panel}. */
export interface PanelProps {
  /** The panel's title. */
  title: string;
  /** The spinner's label while it loads ("Loading traffic over time"). Default: "Loading" and the title. */
  loadingLabel?: string;
  /** A test id. */
  testId: string;
  /** Its reads: the panel waits for all of them. */
  states: readonly PanelState[];
  /** Controls beside the title (a selector). */
  actions?: ReactNode;
  /** The content, once every read answered. */
  children: () => ReactNode;
  /** Extra class names. */
  className?: string;
  /** Whether it is drawn in a card with its title. Default `true`. */
  framed?: boolean;
}

/** See the module's description. */
export function Panel({
  title,
  loadingLabel,
  testId,
  states,
  actions,
  children,
  className,
  framed = true,
}: PanelProps) {
  const t = useText(ANALYTICS_PANEL_TEXT);
  const failed = states.find(
    (state) => state.error !== null && state.error !== undefined,
  );
  let body: ReactNode;
  if (failed !== undefined) {
    body =
      isApiError(failed.error) && failed.error.status === 404 ? (
        <p className="panel-absent">{t("absent")}</p>
      ) : (
        <ErrorView
          error={failed.error}
          title={t("loadFailed", { title })}
          headingLevel={3}
          onRetry={() => {
            for (const state of states) void state.refetch();
          }}
        />
      );
  } else if (states.some((state) => state.isPending)) {
    body = <Spinner label={loadingLabel ?? t("loading", { title })} />;
  } else {
    body = children();
  }
  if (!framed)
    return (
      <section
        className={`analytics-panel ${className ?? ""}`}
        aria-label={title}
        data-testid={testId}
      >
        {body}
      </section>
    );
  return (
    <div
      className={`analytics-panel ${className ?? ""}`}
      data-testid={testId}
    >
      <Card
        title={title}
        actions={actions}
      >
        {body}
      </Card>
    </div>
  );
}
