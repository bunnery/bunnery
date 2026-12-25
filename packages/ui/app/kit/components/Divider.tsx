/** `Divider`: a rule with a word in it, between two ways to do the same thing ("or"). */
import { useText } from "../i18n/context";
import { dividerText } from "./text";

/** Props of {@link Divider}. */
export interface DividerProps {
  /** The word in the rule. Default: "or", in the page's language. */
  label?: string;
}

/** See the module comment. */
export function Divider({ label }: DividerProps) {
  const t = useText(dividerText);
  return (
    <div
      className="divider"
      role="separator"
    >
      <span className="divider-label">{label ?? t("or")}</span>
    </div>
  );
}
