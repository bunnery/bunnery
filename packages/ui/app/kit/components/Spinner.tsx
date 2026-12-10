import { cx } from "./classNames";
import { revealOnLeave } from "./reveal";

/** Props of {@link Spinner}. */
export interface SpinnerProps {
  /** What is loading; read by screen readers. Defaults to `"Loading"`. */
  label?: string;
  /** Show the label next to the spinner. Defaults to `false` (screen readers only). */
  showLabel?: boolean;
  /** Extra class names. */
  className?: string;
}

/**
 * A loading indicator with a live `status` role. It fades in after a short
 * pause, so a quick load never flashes it, and when it is removed the content
 * that replaced it fades in while it fades out ({@link revealOnLeave}).
 */
export function Spinner({
  label = "Loading",
  showLabel = false,
  className,
}: SpinnerProps) {
  return (
    <span
      ref={revealOnLeave}
      className={cx("spinner-wrap", className)}
      role="status"
    >
      <span
        className="spinner"
        aria-hidden="true"
      />
      <span className={showLabel ? "spinner-label" : "visually-hidden"}>
        {label}
      </span>
    </span>
  );
}
