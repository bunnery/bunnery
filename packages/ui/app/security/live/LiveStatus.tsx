/** The header's live-status badge: the kit's, with this app's wording. */
import { LiveStatusBadge } from "../../kit/components/LiveStatusBadge";
import { useLiveStatus } from "./context";
import { useText } from "../../kit/i18n";
import { liveStatusInfo } from "./statusInfo";
import { LIVE_TEXT } from "./text";

/** See the module's description. */
export function LiveStatus() {
  const status = useLiveStatus();
  const t = useText(LIVE_TEXT);
  return (
    <LiveStatusBadge
      state={status.state}
      info={liveStatusInfo(status, t)}
    />
  );
}
