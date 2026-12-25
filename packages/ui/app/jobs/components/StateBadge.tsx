import type { JobState } from "../api/contract";
import { useText } from "../../kit/i18n";
import { STATE_TEXT, stateHint, stateLabel } from "./stateText";
import { cx } from "../../kit/components/classNames";

/** Props of {@link StateBadge}. */
export interface StateBadgeProps {
  /** The job state. */
  state: JobState;
  /** Extra class names. */
  className?: string;
}

/**
 * A job state, colour-coded by the `--state-*` tokens, with a tooltip where
 * the label alone could mislead ({@link stateHint}: "Retrying" is the
 * `failed` state).
 */
export function StateBadge({ state, className }: StateBadgeProps) {
  const ts = useText(STATE_TEXT);
  return (
    <span
      className={cx("state-badge", `state-${state}`, className)}
      title={stateHint(ts, state)}
    >
      <span
        className="state-dot"
        aria-hidden="true"
      />
      {stateLabel(ts, state)}
    </span>
  );
}
