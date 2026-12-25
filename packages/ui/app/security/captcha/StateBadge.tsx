/** A CAPTCHA provider's breaker as a badge: up, trying again, or down. */
import type { ProviderState } from "./reported";
import { Badge } from "../../kit/components/Badge";
import { useText } from "../../kit/i18n/context";
import { CAPTCHA_STATUS_TEXT } from "./text";

/** Props of {@link StateBadge}. */
export interface StateBadgeProps {
  /** The state. */
  state: ProviderState;
}

/** See the module's description. */
export function StateBadge({ state }: StateBadgeProps) {
  const t = useText(CAPTCHA_STATUS_TEXT);
  if (state === "down") return <Badge tone="danger">{t("stateDown")}</Badge>;
  if (state === "trial") return <Badge tone="warning">{t("stateTrial")}</Badge>;
  return <Badge tone="success">{t("stateUp")}</Badge>;
}
