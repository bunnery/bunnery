/** The agents screens' types, keys and states. */
import type { BadgeTone } from "../../../kit/components/Badge";
import type { Routes } from "../../api/routes.gen";
import type { AGENT_STATUS_TEXT } from "./statusText";

/** An agent as the API returns it. */
export type AgentDto = Routes["GET /agents"]["responses"][200]["items"][number];

/** The agents screens' query keys. */
export const agentKeys = {
  /** A page of the list. */
  list: (cursor: string | undefined, limit: number) =>
    ["agents", "list", cursor ?? null, limit] as const,
  /** One agent. */
  detail: (id: string) => ["agents", "detail", id] as const,
};

/** An agent's state: the key of its name in `AGENT_STATUS_TEXT`, and its badge's tone. */
export const STATUS: Record<
  AgentDto["status"],
  {
    readonly label: keyof (typeof AGENT_STATUS_TEXT)["messages"];
    readonly tone: BadgeTone;
  }
> = {
  "never-seen": { label: "neverSeen", tone: "neutral" },
  ok: { label: "ok", tone: "success" },
  late: { label: "late", tone: "warning" },
  offline: { label: "offline", tone: "danger" },
  "signature-failing": { label: "signatureFailing", tone: "danger" },
  revoked: { label: "revoked", tone: "neutral" },
  unreadable: { label: "unreadable", tone: "danger" },
};

/** Whether the API answered that a feature is not configured: a `404` on its route (agents, alerts). */
export function notConfigured(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { status?: unknown }).status === 404
  );
}
