/**
 * The WebSocket reference's words that its model writes (the sidebar's
 * groups, where the subprotocol was read from, why an address value is
 * refused). A module of its own, so the embedding surface's `wsModel`
 * namespace gains no name.
 */
import { defineMessages } from "../../../../kit/i18n/define";

/** See the module's description. */
export const WS_MODEL_TEXT = defineMessages("docs.ws.model", {
  /** The sidebar group of the connection's own panels. */
  groupConnection: "Connection",
  /** The sidebar group of the channels. */
  groupChannels: "Channels",
  /** The sidebar group of the operations. */
  groupOperations: "Operations",
  /** The sidebar group of the messages a client sends. */
  groupControl: "Control messages",
  /** The sidebar group of the messages the server sends. */
  groupEvents: "Event messages",
  /** The sidebar entry of the connection's limits. */
  limits: "Limits",
  /** The sidebar entry of the close codes. */
  closeCodes: "Close codes",
  /** The sidebar entry of the reasons an upgrade is refused. */
  refusals: "Upgrade refusals",
  /** The subprotocol came from a server's extension; `servers.<key>` is the document's path, kept as it is. */
  fromServer: "from servers.{server} ({key})",
  /** The subprotocol came from the connection channel's extension. */
  fromConnection: "from the connection channel ({key})",
  /** Stands in for the extension's name when the document gives none. */
  extension: "subprotocol extension",
  /** The subprotocol came from the connection channel's description. */
  fromProse: "from the connection channel's description",
  /** The document states no subprotocol. */
  notStated: "not stated in the document",
  /** The document states none, and the one shown is the configured default. */
  configuredDefault: "not stated; the configured default",
  /** An address value too long, in characters. */
  tooLong: "At most {max, number} characters (this is {length, number}).",
  /** An address value too short, in characters. */
  tooShort: "At least {min, number} characters.",
  /** An address value that does not match its pattern; the pattern is kept as it is. */
  pattern: "Must match {pattern}.",
});

/** How the limits read: their units, in words. */
export const WS_FORMAT_TEXT = defineMessages("docs.ws.format", {
  /** A size in bytes. */
  bytes: "{value, number} bytes",
  /** A size in bytes, with the same size in a binary unit (KiB, MiB, GiB), kept as it is. */
  bytesScaled: "{value, number} bytes ({scaled, number} {unit})",
  /** A time in milliseconds. */
  ms: "{value, number} ms",
  /** A time in milliseconds, with the same time in minutes. */
  msMinutes: "{value, number} ms ({minutes, number} min)",
  /** A time in milliseconds, with the same time in seconds. */
  msSeconds: "{value, number} ms ({seconds, number} s)",
  /** A rate per second. */
  perSecond: "{value, number} / s",
});
