/** The approvals screens' types, keys and wording. */
import type { SecurityApiPermission } from "@kingsleyweb/bun-security/control/contract";
import type { BadgeTone } from "../../../kit/components/Badge";
import type { Routes } from "../../api/routes.gen";
import type { RealActor } from "../../components/actor";

/** An approval as the API returns it. */
export type ApprovalDto =
  Routes["GET /approvals"]["responses"][200]["items"][number];

/** The approvals screens' query keys. */
export const approvalKeys = {
  /** A page of the list. */
  list: (cursor: string | undefined, limit: number) =>
    ["approvals", "list", cursor ?? null, limit] as const,
  /** One approval. */
  detail: (id: string) => ["approvals", "detail", id] as const,
  /** Its policy change's diff. */
  diff: (id: string) => ["approvals", "diff", id] as const,
};

/** What an approval would do, for people. */
export const ACTIONS: Record<ApprovalDto["action"], string> = {
  "policy.publish": "Publish a policy",
  "policy.rollback": "Roll a policy back",
  "roleBinding.create": "Bind a role",
  "roleBinding.delete": "Remove a role binding",
  "serviceIdentity.put": "Change a service identity",
  "serviceIdentity.delete": "Remove a service identity",
  "bans.lift": "Lift matching bans",
  "sessionPolicy.update": "Change the idle timeout",
};

/** A status, for people, and its badge's tone. */
export const STATUSES: Record<
  ApprovalDto["status"],
  { readonly label: string; readonly tone: BadgeTone }
> = {
  pending: { label: "Pending", tone: "warning" },
  review: { label: "Review (published in an emergency)", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  expired: { label: "Expired", tone: "neutral" },
  stale: { label: "Stale (the policy moved on)", tone: "neutral" },
};

/** Whether an approval changes a policy (so it has a diff and an impact estimate). */
export function changesPolicy(approval: ApprovalDto): boolean {
  return approval.action.startsWith("policy.");
}

/**
 * The permission that decides `approval` on its scope: the one its change
 * needs (the control plane's `permissionFor`).
 */
export function decidingPermission(
  approval: ApprovalDto,
): SecurityApiPermission {
  if (approval.action.startsWith("policy.")) return "policy:publish";
  if (approval.action.startsWith("roleBinding.")) return "roles:write";
  if (approval.action.startsWith("bans.")) return "bans:write";
  return "identities:write";
}

/** Whether an approval may still be decided. */
export function isOpen(approval: ApprovalDto): boolean {
  return approval.status === "pending" || approval.status === "review";
}

/** Who is behind a session or a request: the operator, and the person acting for them. */
interface Behind {
  /** The operator's id. */
  readonly id: string;
  /** The operator's name, when known. */
  readonly name?: string | null;
  /** The person acting on the operator's behalf, or `null`. */
  readonly realActor?: RealActor | null;
}

/**
 * The person behind both the session on screen (`me`) and `approval`'s
 * request, when there is one: the control plane refuses that decision
 * (`403 self_approval`), so the screen does not offer it. Either side's
 * operator or real actor counts. An approval opened before real actors were
 * recorded compares its author alone.
 */
export function sharedPerson(
  me: Behind,
  approval: ApprovalDto,
): RealActor | null {
  const theirs = new Set([approval.author]);
  const real = approval.authorRealActor as RealActor | null | undefined;
  if (real !== null && real !== undefined) theirs.add(real.id);
  const mine: RealActor[] = [
    typeof me.name === "string" ? { id: me.id, name: me.name } : { id: me.id },
  ];
  if (me.realActor !== null && me.realActor !== undefined)
    mine.push(me.realActor);
  return mine.find((person) => theirs.has(person.id)) ?? null;
}
