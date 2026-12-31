/**
 * The body each kind of document holds, as the control plane writes it, and
 * the one place a stored document is read as its kind's body.
 */
import type { AgentHealthBody, AgentKeyBody } from "../control/agents";
import type { AlertChannelSpec, AlertRuleSpec } from "../control/alerts/types";
import type {
  ApprovalBody,
  BindingBody,
  DraftBody,
  GroupBody,
  IdentityBody,
  PolicyHeadBody,
  ServiceBody,
} from "../control/plane";
import type { PolicyBody, SessionBody } from "../control/sessions";
import type { StoredClient, StoredSettings } from "../partners/registry";
import type { JsonValue } from "@bunnery/contract";
import type { StoredDoc } from "./types";

/** Each kind's body, as the control plane writes it. */
export interface DocBodies {
  /** A service. */
  readonly service: ServiceBody;
  /** A group. */
  readonly group: GroupBody;
  /** A scope's policy head. */
  readonly policy: PolicyHeadBody;
  /** A service identity. */
  readonly serviceIdentity: IdentityBody;
  /** An agent's key. */
  readonly agentKey: AgentKeyBody;
  /** An agent's last heartbeat. */
  readonly agentHealth: AgentHealthBody;
  /** A role binding. */
  readonly roleBinding: BindingBody;
  /** An alert channel. */
  readonly alertChannel: AlertChannelSpec;
  /** An alert rule. */
  readonly alertRule: AlertRuleSpec;
  /** An approval. */
  readonly approval: ApprovalBody;
  /** A scope's draft. */
  readonly policyDraft: DraftBody;
  /** The idle-timeout setting. */
  readonly sessionPolicy: PolicyBody;
  /** An operator's session. */
  readonly operatorSession: SessionBody;
  /** A partner client (read with `open: false`, its sealed fields are left sealed). */
  readonly partnerClient: StoredClient;
  /** The partner gateway settings. */
  readonly partnerSettings: StoredSettings;
}

/** `doc`'s body, read as `kind`'s: `doc` is a document of that kind. */
export function bodyOf<K extends keyof DocBodies>(
  _kind: K,
  doc: StoredDoc,
): DocBodies[K] {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a stored document's body: the control plane wrote it as its kind's body, and the store answers what it was given
  return doc.doc as DocBodies[K] & JsonValue;
}
