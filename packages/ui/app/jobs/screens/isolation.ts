/**
 * A summoner's isolation in words: what a provider declares
 * (`capabilities.isolation`, `ProviderDto.isolation`) and what a summon
 * policy requires (`policy.requireIsolation`). Shared by the Summon tab, its
 * Policy block and the Providers screen. A value this build does not know is
 * shown as its raw string.
 */
import type { SummonCapabilitiesDto, SummonPolicyDto } from "../api/types";
import { defineMessages, getText } from "../../kit/i18n";

/** The isolation messages. */
export const ISOLATION_TEXT = defineMessages("jobs.isolation", {
  /** The label of a provider's declared isolation. */
  label: "Isolation",
  /** What the declared isolation row shows. */
  hint: "How the platform keeps each unit's code apart from the host and from other jobs, as the provider declares it.",
  /** A provider that declares no isolation: it promises none. */
  notDeclared: "Not declared, so none is promised",
  /**
   * A declared isolation: its boundary, whether each job has its own, and
   * its network access. `boundary`, `perJob` and `egress` are the API's
   * values (`perJob` as `yes` or `no`); an unknown one shows as it is.
   */
  declared:
    "{boundary, select, none {No boundary} container {Container} gvisor {gVisor sandbox} microvm {MicroVM} vm {Virtual machine} other {{boundary}}}, {perJob, select, yes {one per job} other {shared by a unit's jobs}}, {egress, select, none {no network access} restricted {restricted network access} open {open network access} other {{egress} network access}}",
  /** The label of the policy's required isolation. */
  requiredLabel: "Isolation required",
  /** What the required isolation row means. */
  requiredHint:
    "What the summoner must declare. One that declares less is refused, so this queue summons nothing.",
  /** A policy that requires no isolation; lower case, as the Policy block's values are. */
  notRequired: "none",
  /**
   * A required isolation: the weakest boundary accepted, then, when asked,
   * one per job and the most open network access accepted. `perJob` is
   * `yes` or `no`, `egress` `any` when the policy names none.
   */
  required:
    "{boundary, select, none {any boundary} container {a container or stronger} gvisor {a gVisor sandbox or stronger} microvm {a MicroVM or virtual machine} vm {a virtual machine or MicroVM} other {{boundary} or stronger}}{perJob, select, yes {, one per job} other {}}{egress, select, any {} none {, no network access} restricted {, restricted network access at most} open {} other {, {egress} network access at most}}",
});

/** A declared isolation in words, or "Not declared" when there is none. */
export function isolationDeclaredText(
  isolation: SummonCapabilitiesDto["isolation"],
): string {
  const t = getText(ISOLATION_TEXT);
  if (isolation === undefined) {
    return t("notDeclared");
  }
  return t("declared", {
    boundary: String(isolation.boundary),
    perJob: isolation.perJob ? "yes" : "no",
    egress: String(isolation.egress),
  });
}

/** A policy's required isolation in words, or "None" when it asks for none. */
export function isolationRequiredText(
  required: SummonPolicyDto["requireIsolation"],
): string {
  const t = getText(ISOLATION_TEXT);
  if (required === undefined) {
    return t("notRequired");
  }
  const asked =
    typeof required === "string" ? { boundary: required } : required;
  return t("required", {
    boundary: String(asked.boundary),
    perJob: "perJob" in asked && asked.perJob === true ? "yes" : "no",
    egress:
      "egress" in asked && asked.egress !== undefined
        ? String(asked.egress)
        : "any",
  });
}
