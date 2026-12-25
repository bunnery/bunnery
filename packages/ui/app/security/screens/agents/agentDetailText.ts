/** One agent's page's text. */
import { defineMessages } from "../../../kit/i18n";

/** One agent's page's messages. */
export const AGENT_DETAIL_TEXT = defineMessages("security.agentDetail", {
  /** The link and breadcrumb back to the agents list. */
  back: "Agents",
  /** The spinner's label while the agent is read. */
  loading: "Loading the agent",
  /** The error shown when the agent could not be read. */
  readFailed: "The agent could not be read",
  /** The error when rotating failed; `reason` is the API's explanation. */
  rotateFailedReason: "Not rotated: {reason}",
  /** The error when rotating failed without an explanation. */
  rotateFailed: "Not rotated.",
  /** The label of the new secret, shown once. */
  secretLabel: "The agent's new secret",
  /** What to do with a new secret that replaced one that could not be read; `id` is the agent's id. */
  secretUseUnreadable:
    'Configure agent "{id}" with it; its old secret could not be read, so the agent is refused until it uses this one',
  /** What to do with a new secret; `id` is the agent's id. */
  secretUse:
    'Configure agent "{id}" with it; its old secret is accepted until the agent first uses this one, or 24 hours',
  /** The notice on an agent whose key could not be read, to someone who may rotate it. */
  unreadableCanWrite:
    "This agent's key could not be read: its secret was sealed with a key the store no longer has (the sealing key changed or was lost). Its requests are refused. Rotate its secret to make a new one, then configure the agent with it.",
  /** The same notice, to someone who may not rotate it. */
  unreadableCannot:
    "This agent's key could not be read: its secret was sealed with a key the store no longer has (the sealing key changed or was lost). Its requests are refused. Someone with agents:write on its service can rotate its secret to make a new one.",
  /** The actions card's title. */
  actions: "Actions",
  /** The button that makes the agent a new secret. */
  rotate: "Rotate its secret",
  /** The button that asks to revoke the agent's key. */
  revoke: "Revoke",
  /** The facts card's title. */
  facts: "Facts",
  /** The agent's id's label. */
  id: "Id",
  /** The agent's service's label. */
  service: "Service",
  /** The label of when the agent's key was made. */
  keyMade: "Key made",
  /** When the key was made and by whom; `at` is the time, and the `by` tag holds the operator who made it (their name, else their id). */
  madeBy: "{at} by <by></by>",
  /** The label of when the key was last rotated. */
  rotated: "Rotated",
  /** A key never rotated. */
  rotatedNever: "never",
  /** When the key was rotated, while its old secret still opens; `rotated` is when it was rotated, `until` until when the old secret is accepted. */
  rotatedPrevious:
    "{rotated}; the old secret is accepted until {until} or its first use of the new one",
  /** The label of when the key was revoked. */
  revoked: "Revoked",
  /** The label of the agent's last heartbeat. */
  lastSeen: "Last heartbeat",
  /** The heartbeat card's title. */
  reported: "What it reported",
  /** Shown when the agent never sent a heartbeat. */
  noHeartbeat: "No heartbeat yet.",
  /** The agent's software version's label. */
  agentVersion: "Agent version",
  /** The label of the bundle the agent last verified. */
  bundle: "Bundle",
  /** An agent with no bundle; `expired` is `"true"` when its bundle has expired. */
  bundleNone:
    "none (on its host's own policy){expired, select, true { — expired, still enforced} other {}}",
  /** The bundle the agent verified; `version` is its number, `key` the signing key's id ("?" when not reported), `expired` `"true"` when it has expired. */
  bundleVerified:
    "version {version}, verified with key {key}{expired, select, true { — expired, still enforced} other {}}",
  /** The label of the bans the agent holds. */
  bans: "Bans held",
  /** The bans the agent holds; `count` is how many, `seq` the sequence number it has reached. */
  bansHeld: "{count, number} (sequence {seq})",
  /** The label of the agent's signature health. */
  signatures: "Signatures",
  /** Signatures that verify. */
  signaturesOk: "OK",
  /** Signatures that fail. */
  signaturesFailing: "Failing",
  /** The label of the last error the agent reported. */
  lastError: "Last error",
  /** The label of the ban reports the agent dropped. */
  bansDropped: "Ban reports dropped",
  /** An agent too old to report dropped ban reports. */
  bansDroppedUnknown: "not reported (an older agent)",
  /** No ban report dropped. */
  bansDroppedNone: "none since its previous heartbeat",
  /** Ban reports dropped; `count` is how many. */
  bansDroppedSome:
    "{count, number} since its previous heartbeat (past its cap, or unsendable); its engine still enforces them",
  /** The warnings' heading. */
  warnings: "Warnings",
  /** Shown when no warning is in force. */
  warningsNone: "None in force.",
  /** A warning in force; `kind` is its kind (as code), `since` when it began. */
  warning: "<code>{kind}</code> since {since}",
  /** A warning in force about a share of the requests; `share` is that share, 0 to 1. */
  warningShare:
    "<code>{kind}</code> since {since}, {share, number, percent} of requests",
  /** The IP feeds' heading, and the table's name read by screen readers. */
  feeds: "IP feeds",
  /** Shown when the agent has no IP feed. */
  feedsNone: "None configured.",
  /** The column of each feed's id. */
  colFeed: "Feed",
  /** The column of each feed's entry count. */
  colEntries: "Entries",
  /** The column of each feed's last refresh. */
  colRefreshed: "Refreshed",
  /** The column of each feed's last attempt. */
  colTried: "Last tried",
  /** The column of each feed's last failure. */
  colFailure: "Last failure",
  /** The revoke confirmation's title; `id` is the agent's id. */
  revokeTitle: 'Revoke agent "{id}"',
  /** The revoke confirmation's button. */
  revokeConfirm: "Revoke",
  /** The revoke confirmation's button while it revokes. */
  revoking: "Revoking…",
  /** The revoke confirmation's explanation. */
  revokeBody:
    "Its key stops working at once: the agent keeps enforcing its last bundle and bans, but gets nothing new.",
});
