import { useText } from "../i18n/context";
import { ERROR_TEXT } from "./errorText";

/** Props of {@link ProblemCode}. */
export interface ProblemCodeProps {
  /** The problem's code: the API's, or the client's `HTTP_<status>` when it sent none. */
  code: string;
  /** The HTTP status, `0` when no response arrived. */
  status: number;
  /** The element's class name. */
  className: string;
}

/**
 * The line under a problem's heading, in the kit's error views: the code the
 * API sent ("Error code QUEUE_NOT_FOUND"), or, for a failure it sent no code
 * for, the status it answered with ("The server answered with status 503.").
 * Nothing for a failure with neither.
 */
export function ProblemCode({ code, status, className }: ProblemCodeProps) {
  const t = useText(ERROR_TEXT);
  if (!code.startsWith("HTTP_")) {
    return (
      <span className={className}>
        {t("code")} <code>{code}</code>
      </span>
    );
  }
  return status > 0 ? (
    <span className={className}>{t("status", { status })}</span>
  ) : null;
}
