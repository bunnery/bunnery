/** The audit screens' types, query keys and filters (URL parameters). */
import type { Routes } from "../../api/routes.gen";
import { getText } from "../../../kit/i18n";
import { numberParam } from "../../components/urlParams";
import { AUDIT_PHASE_TEXT } from "./phaseText";

/** An audit entry as the API returns it. */
export type AuditEntryDto =
  Routes["GET /audit"]["responses"][200]["items"][number];

/** `GET /audit/verify`. */
export type AuditVerifyDto = Routes["GET /audit/verify"]["responses"][200];

/** A signed checkpoint. */
export type AuditCheckpointDto =
  Routes["GET /audit/checkpoints"]["responses"][200]["items"][number];

/** The list's filters, as the URL holds them. */
export interface AuditFilters {
  /** One operator's entries, or empty. */
  readonly actor: string;
  /** The entries made by this person on an operator's behalf (`realActor`), or empty. */
  readonly realActor: string;
  /** One action (`policy.publish`), or empty. */
  readonly action: string;
  /** Entries at or after, epoch ms. */
  readonly since: number | undefined;
  /** Entries before, epoch ms. */
  readonly until: number | undefined;
  /** Newest first (the default) or oldest first. */
  readonly direction: "asc" | "desc";
}

/** The filters in `params`, defaulted. */
export function auditFiltersOf(params: URLSearchParams): AuditFilters {
  return {
    actor: params.get("actor") ?? "",
    realActor: params.get("realActor") ?? "",
    action: params.get("action") ?? "",
    since: numberParam(params, "since"),
    until: numberParam(params, "until"),
    direction: params.get("direction") === "asc" ? "asc" : "desc",
  };
}

/** The list query for `filters` on `scope` (`global` reads every scope's entries). */
export function auditQuery(
  scope: string,
  filters: AuditFilters,
): {
  scope?: string;
  actor?: string;
  realActor?: string;
  action?: string;
  since?: number;
  until?: number;
  direction: "asc" | "desc";
} {
  return {
    ...(scope === "global" ? {} : { scope }),
    ...(filters.actor.trim() === "" ? {} : { actor: filters.actor.trim() }),
    ...(filters.realActor.trim() === ""
      ? {}
      : { realActor: filters.realActor.trim() }),
    ...(filters.action.trim() === "" ? {} : { action: filters.action.trim() }),
    ...(filters.since === undefined ? {} : { since: filters.since }),
    ...(filters.until === undefined ? {} : { until: filters.until }),
    direction: filters.direction,
  };
}

/** The audit screens' query keys. */
export const auditKeys = {
  /** A page of the list. */
  list: (
    scope: string,
    filters: AuditFilters,
    cursor: string | undefined,
    limit: number,
  ) => ["audit", "list", scope, filters, cursor ?? null, limit] as const,
  /** One entry. */
  entry: (n: number) => ["audit", "entry", n] as const,
  /** The chain's verification (run on demand). */
  verify: () => ["audit", "verify"] as const,
  /** The latest signed checkpoint. */
  checkpoint: () => ["audit", "checkpoint"] as const,
};

/** An entry's phase and reconciled status, for people. */
export function phaseOf(entry: AuditEntryDto): string {
  const t = getText(AUDIT_PHASE_TEXT);
  if (entry.phase === "event") return t("event");
  if (entry.phase === "done") return t("done");
  switch (entry.status) {
    case "done":
      return t("intentDone");
    case "completed-unconfirmed":
      return t("intentApplied");
    case "not-applied":
      return t("intentNotApplied");
    default:
      return t("intent");
  }
}
