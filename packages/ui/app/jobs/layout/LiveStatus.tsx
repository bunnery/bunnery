import { LiveStatusBadge } from "../../kit/components/LiveStatusBadge";
import { useText } from "../../kit/i18n";
import { useUiConfig } from "../context";
import { useLiveStatus } from "../live";
import { liveStatusInfo } from "./liveStatusInfo";
import { LIVE_TEXT } from "./text";

/**
 * The header's live-status badge: live, connecting, reconnecting, or polling
 * (see {@link liveStatusInfo}), on the kit's badge, which announces each
 * change of state.
 */
export function LiveStatus() {
  const status = useLiveStatus();
  const { sections } = useUiConfig();
  const t = useText(LIVE_TEXT);
  return (
    <LiveStatusBadge
      state={status.state}
      info={liveStatusInfo(status, t, { docsOnly: !sections.manage })}
    />
  );
}
