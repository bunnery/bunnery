import type { BadgeTone } from "../../kit/components/Badge";
import type { Text } from "../../kit/i18n";
import type { LiveStatus } from "../live";
import type { LIVE_TEXT } from "./text";
import { POLL_INTERVAL_MS } from "../queryClient";

/** What the live-status badge says. */
export interface LiveStatusInfo {
  /** Short badge text. */
  text: string;
  /** Tooltip explaining it. */
  title: string;
  /** Colour. */
  tone: BadgeTone;
}

/** Options of {@link liveStatusInfo}. */
export interface LiveStatusInfoOptions {
  /** The UI shows documentation only (`sections.manage` off): the badge says "Live off". Defaults to `false`. */
  docsOnly?: boolean;
}

/**
 * The badge's content, from the live client's status, in the words of `t`
 * (the badge's `useText(LIVE_TEXT)`): `Live`, `Connecting…`,
 * `Reconnecting…`, or `Polling Ns` when there is no socket (off) or the
 * server refused it. A backend whose events are only its own process's
 * (`events: "local"`), or whose producers do not publish
 * (`publishing: false`), is a warning in every state, and the text says why.
 */
export function liveStatusInfo(
  status: LiveStatus,
  t: Text<typeof LIVE_TEXT.messages>,
  options: LiveStatusInfoOptions = {},
): LiveStatusInfo {
  if (options.docsOnly) {
    // No screen here uses live updates or polls, so neither the poll period
    // nor the backend's event warnings mean anything.
    return { text: t("off"), title: t("offTitle"), tone: "neutral" };
  }
  const seconds = Math.round(POLL_INTERVAL_MS / 1000);
  const { events, publishing } = status;
  const warnings = [
    ...(events === "local" ? [t("warnLocal")] : []),
    ...(publishing === false ? [t("warnNotPublishing")] : []),
  ];
  const backend = t("backend", {
    events,
    publishing: publishing === null ? "unknown" : publishing ? "yes" : "no",
  });
  const detail = status.detail ? ` ${sentence(status.detail)}` : "";
  const suffix = warnings.length > 0 ? ` · ${warnings.join(" · ")}` : "";
  const warn = warnings.length > 0;

  switch (status.state) {
    case "live":
      return {
        text: `${t("live")}${suffix}`,
        title: t("liveTitle", { backend }),
        tone: warn ? "warning" : "success",
      };
    case "connecting":
      return {
        text: `${t("connecting")}${suffix}`,
        title: t("connectingTitle", { seconds, backend }),
        tone: warn ? "warning" : "info",
      };
    case "reconnecting":
      return {
        text: `${t("reconnecting")}${suffix}`,
        title: t("reconnectingTitle", { seconds, detail, backend }),
        tone: "warning",
      };
    case "refused":
      return {
        text: `${t("polling", { seconds })}${suffix}`,
        title: t("refusedTitle", { seconds, detail, backend }),
        tone: "warning",
      };
    case "off":
      return {
        text: `${t("polling", { seconds })}${suffix}`,
        title: t("pollingTitle", { seconds, detail, backend }),
        tone: warn ? "warning" : "neutral",
      };
  }
}

/** `text` ending in a full stop. */
function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}
