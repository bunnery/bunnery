/** An agent's state, as the agents list and an agent's page name it. */
import { defineMessages } from "../../../kit/i18n";

/** An agent's state's messages. */
export const AGENT_STATUS_TEXT = defineMessages("security.agentStatus", {
  /** An agent that never sent a heartbeat. */
  neverSeen: "Never seen",
  /** An agent whose heartbeats arrive on time. */
  ok: "OK",
  /** An agent that missed 3 heartbeats. */
  late: "Late",
  /** An agent that missed 10 heartbeats. */
  offline: "Offline",
  /** An agent whose signatures fail. */
  signatureFailing: "Signature failing",
  /** An agent whose key was revoked. */
  revoked: "Revoked",
  /** An agent whose key could not be read (the store's sealing key changed or was lost). */
  unreadable: "Key unreadable",
});
