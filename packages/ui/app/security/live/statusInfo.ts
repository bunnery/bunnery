/** What the header's live badge says for each state. */
import type { LiveStatusBadgeInfo } from "../../kit/components/LiveStatusBadge";
import type { Text } from "../../kit/i18n";
import type { LiveStatus } from "./context";
import { POLL_INTERVAL_MS } from "../queryClient";
import type { LIVE_TEXT } from "./text";

/** The badge's text, title and tone for `status`, in the words of `t` (the badge's `useText(LIVE_TEXT)`). */
export function liveStatusInfo(
  status: LiveStatus,
  t: Text<typeof LIVE_TEXT.messages>,
): LiveStatusBadgeInfo {
  const seconds = Math.round(POLL_INTERVAL_MS / 1000);
  const detail = {
    hasDetail: status.detail === null ? "no" : "yes",
    detail: status.detail ?? "",
  };
  switch (status.state) {
    case "live":
      return {
        text: t("live"),
        title: t("liveTitle"),
        tone: "success",
      };
    case "connecting":
      return {
        text: t("connecting"),
        title: t("connectingTitle", { seconds }),
        tone: "info",
      };
    case "reconnecting":
      return {
        text: t("reconnecting"),
        title: t("reconnectingTitle", { seconds, ...detail }),
        tone: "warning",
      };
    case "refused":
      return {
        text: t("polling", { seconds }),
        title: t("refusedTitle", { seconds, ...detail }),
        tone: "warning",
      };
    case "off":
      return {
        text: t("polling", { seconds }),
        title: t("offTitle", { seconds }),
        tone: "neutral",
      };
  }
}
