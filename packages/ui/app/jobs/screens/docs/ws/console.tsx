import type { ReactNode } from "react";
import type { EventName, JobsApiMode } from "../../../api/types";
import type { WsConsole, wsModel } from "@bunnery/ui/docs/embed";
import type { Text } from "../../../../kit/i18n";
import { getText } from "../../../../kit/i18n";
import { parseChannel } from "../../events/eventLog";
import { DOCS_WS_TEXT } from "../text";
import { eventsLink } from "./links";

/**
 * The console seam for the reference (`WsConsole`): `channelLink` is
 * `eventsLink` on the filled address, `messageLink` an event message's
 * kind's broad channel (`queues` / `runners` / `workers`) when the document
 * has it, else `all`, filtered to the one type. Its words are `t`'s, the
 * locale shown by default.
 */
export function eventsConsole(
  mode: JobsApiMode,
  available: boolean,
  t: Text<(typeof DOCS_WS_TEXT)["messages"]> = getText(DOCS_WS_TEXT),
): WsConsole {
  return {
    available,
    label: t("console"),
    unavailableReason: t.rich("consoleUnavailable", {
      permission: "events.connect",
      code: renderCode,
    }),
    noChannelReason: (channel) =>
      t.rich("consoleNoChannel", { channel, mode, code: renderCode }),
    channelLink: (channel, types) =>
      eventsLink(channel, types as readonly EventName[], mode),
    messageLink: (message, doc: wsModel.WsDoc) => {
      if (message.event === null) {
        return null;
      }
      // Each kind's broad channel. Worker events are off `all` and `queues`,
      // so `workers` is the only one that carries them.
      const broad =
        message.event.kind === "queue"
          ? "queues"
          : message.event.kind === "worker"
            ? "workers"
            : "runners";
      const channel = [broad, "all"].find((key) =>
        doc.channels.some((candidate) => candidate.key === key),
      );
      if (channel === undefined) {
        return null;
      }
      const params = new URLSearchParams({
        channel,
        types: message.event.type,
      });
      return parseChannel(channel, mode) === null
        ? null
        : `/events?${params.toString()}`;
    },
  };
}

/** A message's `code` tag. */
function renderCode(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}
