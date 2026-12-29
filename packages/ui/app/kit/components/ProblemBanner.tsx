import type { DescribeProblem, IsApiError } from "./apiProblem";
import { problemTextProps, serverDescription } from "./apiProblem";
import { Button } from "./Button";
import { cx } from "./classNames";
import { useText } from "../i18n/context";
import { ERROR_TEXT } from "./errorText";
import { ProblemCode } from "./ProblemCode";

/** Props of {@link ProblemBanner}. */
export interface ProblemBannerProps {
  /** What failed: an `ApiError` shows its title, code, detail, context and issues; anything else its message. */
  error: unknown;
  /** A heading override, e.g. "Could not save limits". Defaults to the problem's title. */
  title?: string;
  /** Offers a Retry button when given. */
  onRetry?: () => void;
  /** Offers a Dismiss button when given. */
  onDismiss?: () => void;
  /** Extra class names. */
  className?: string;
}

/** Props of the kit's {@link ProblemBanner}: a UI's, plus how it recognises its `ApiError`. */
export interface KitProblemBannerProps extends ProblemBannerProps {
  /** The UI's `isApiError`; its binding (`app/<ui>/components/ProblemBanner.tsx`) passes it. */
  isApiError: IsApiError;
  /**
   * The UI's words for a problem by its code (`useDescribeProblems` in
   * `app/kit/problems.ts`, which its binding passes). Default: the server's
   * own title, detail and issues, marked as English.
   */
  describe?: DescribeProblem;
}

/** Formats one context value for the banner: strings as-is, the rest as JSON. */
function contextText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * A compact, inline error for a panel or a dialog: one line of title and
 * code, the detail, the problem's `context` as `key=value` chips, and any
 * validation issues. {@link ErrorView} is the full-size version for a screen.
 */
export function ProblemBanner({
  error,
  title,
  onRetry,
  onDismiss,
  className,
  isApiError,
  describe = serverDescription,
}: KitProblemBannerProps) {
  const t = useText(ERROR_TEXT);
  const api = isApiError(error) ? error : null;
  const described = api ? describe(api) : null;
  const heading = title ?? described?.title.text ?? t("title");
  const headingProps =
    title === undefined && described ? problemTextProps(described.title) : {};
  // Under a screen's own heading, a problem without a detail shows its own
  // heading as the detail, as the server's message did before.
  const detail = described
    ? (described.detail ?? (title === undefined ? undefined : described.title))
    : { text: error instanceof Error ? error.message : String(error) };
  const context = api ? Object.entries(api.context) : [];
  return (
    <div
      className={cx("problem-banner", className)}
      role="alert"
    >
      <div className="problem-banner-main">
        <p className="problem-banner-title">
          <strong {...headingProps}>{heading}</strong>
          {api && (
            <ProblemCode
              code={api.code}
              status={api.status}
              className="problem-banner-code"
            />
          )}
        </p>
        {detail?.text && detail.text !== heading && (
          <p
            className="problem-banner-detail"
            {...problemTextProps(detail)}
          >
            {detail.text}
          </p>
        )}
        {context.length > 0 && (
          <ul
            className="problem-banner-context"
            aria-label={t("context")}
          >
            {context.map(([key, value]) => (
              <li key={key}>
                <span className="problem-banner-key">{key}</span>=
                <code>{contextText(value)}</code>
              </li>
            ))}
          </ul>
        )}
        {described && described.issues.length > 0 && (
          <ul className="problem-banner-issues">
            {described.issues.map((issue) => (
              <li key={`${issue.target}:${issue.path}:${issue.message.text}`}>
                <code>
                  {issue.target}
                  {issue.path ? `.${issue.path}` : ""}
                </code>{" "}
                <span {...problemTextProps(issue.message)}>
                  {issue.message.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(onRetry || onDismiss) && (
        <div className="problem-banner-actions">
          {onRetry && (
            <Button
              size="sm"
              onClick={onRetry}
            >
              {t("retry")}
            </Button>
          )}
          {onDismiss && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onDismiss}
            >
              {t("dismiss")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
