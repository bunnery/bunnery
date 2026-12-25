/** The header's live badge's words (`statusInfo.ts`), and why the stream is not live (`LiveProvider.tsx`). */
import { defineMessages } from "../../kit/i18n";

/** The live badge's messages. */
export const LIVE_TEXT = defineMessages("security.live", {
  /** The badge while live updates are on. */
  live: "Live",
  /** Its hover text while live. */
  liveTitle:
    "Live updates are on: bans and policy changes refresh the screen as they happen.",
  /** The badge while connecting. */
  connecting: "Connecting…",
  /** Its hover text while connecting; `seconds` is how often the screen refreshes meanwhile. */
  connectingTitle:
    "Connecting to live updates; until then the screen refreshes every {seconds} seconds.",
  /** The badge while reconnecting. */
  reconnecting: "Reconnecting…",
  /** Its hover text while reconnecting; `seconds` is how often the screen refreshes meanwhile, `hasDetail` is `yes` when `detail` says why ("the API answered 503"). */
  reconnectingTitle:
    "Live updates dropped and will reconnect; meanwhile the screen refreshes every {seconds} seconds{hasDetail, select, yes { ({detail})} other {}}.",
  /** The badge while the screen polls instead; `seconds` is how often. */
  polling: "Polling {seconds}s",
  /** Its hover text when the API refused live updates; `seconds` is how often the screen refreshes, `hasDetail` is `yes` when `detail` says why ("the API answered 403"). */
  refusedTitle:
    "The API refused live updates{hasDetail, select, yes { ({detail})} other {}}; the screen refreshes every {seconds} seconds.",
  /** Its hover text when live updates are off; `seconds` is how often the screen refreshes. */
  offTitle:
    "Live updates are off; the screen refreshes every {seconds} seconds.",
  /** Why the stream is not live: the API's status code for it; `status` is the code. */
  answered: "the API answered {status}",
});
