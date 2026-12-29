import type { DescribeProblem, IsApiError } from "./apiProblem";
import { problemTextProps, serverDescription } from "./apiProblem";
import { Button } from "./Button";
import { useText } from "../i18n/context";
import { ERROR_TEXT } from "./errorText";
import { ProblemCode } from "./ProblemCode";

/** Props of {@link ErrorView}. */
export interface ErrorViewProps {
  /** What failed: an `ApiError` renders its problem fields, anything else a generic message. */
  error: unknown;
  /** A heading override, e.g. "Could not load queues". */
  title?: string;
  /** Offers a retry button when given. */
  onRetry?: () => void;
  /**
   * Render the heading as a heading of this level instead of a paragraph.
   * Use `1` when the error replaces the whole screen, so it still has its
   * `h1`. Defaults to none (a paragraph).
   */
  headingLevel?: 1 | 2 | 3;
}

/** Props of the kit's {@link ErrorView}: a UI's, plus how it recognises its `ApiError`. */
export interface KitErrorViewProps extends ErrorViewProps {
  /** The UI's `isApiError`; its binding (`app/<ui>/components/ErrorView.tsx`) passes it. */
  isApiError: IsApiError;
  /**
   * The UI's words for a problem by its code (`useDescribeProblems` in
   * `app/kit/problems.ts`, which its binding passes). Default: the server's
   * own title, detail and issues, marked as English.
   */
  describe?: DescribeProblem;
}

/**
 * Renders a failed request: title, detail, a line with the API's code (or,
 * when it sent none, the HTTP status), and validation issues. A UI renders
 * it through its binding, which passes its `isApiError`.
 */
export function ErrorView({
  error,
  title,
  onRetry,
  headingLevel,
  isApiError,
  describe = serverDescription,
}: KitErrorViewProps) {
  const t = useText(ERROR_TEXT);
  const Title = headingLevel ? (`h${headingLevel}` as const) : "p";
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
  return (
    <div
      className="error-view"
      role="alert"
    >
      <Title
        className="error-view-title"
        {...headingProps}
      >
        {heading}
      </Title>
      {detail?.text && detail.text !== heading && (
        <p
          className="error-view-detail"
          {...problemTextProps(detail)}
        >
          {detail.text}
        </p>
      )}
      {api && (
        <p className="error-view-meta">
          <ProblemCode
            code={api.code}
            status={api.status}
            className="error-view-code"
          />
        </p>
      )}
      {described && described.issues.length > 0 && (
        <ul className="error-view-issues">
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
      {onRetry && (
        <Button
          variant="secondary"
          onClick={onRetry}
        >
          {t("retry")}
        </Button>
      )}
    </div>
  );
}
