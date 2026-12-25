import type { ProviderDto, ProviderValidationDto } from "../../api/types";
import type { BadgeTone } from "../../../kit/components/Badge";
import { getText } from "../../../kit/i18n";
import { displayText } from "../../format";
import { PROVIDERS_TEXT, TEST_CONNECTION_TEXT } from "./text";

/**
 * A compute provider in plain words: its readiness, and what "Test
 * connection" found.
 *
 * Each table is an exhaustive record of the values the contract lists, so a
 * value added there is a compile error here until it is named, and each
 * lookup shows a value this build does not know as its raw string.
 */

/** A provider's readiness. */
export type ProviderReadiness = ProviderDto["readiness"];

/** The kind a failed preflight classifies as. */
export type ProviderErrorKind = NonNullable<
  ProviderValidationDto["error"]
>["kind"];

/** A check's status. */
export type ProviderCheckStatus =
  ProviderValidationDto["checks"][number]["status"];

/** How a readiness reads. */
interface ReadinessText {
  /** In plain words. */
  label: string;
  /** Its badge colour. */
  tone: BadgeTone;
  /** What it means. */
  hint: string;
}

/** Each readiness's messages and badge colour. */
const READINESS = {
  ready: { label: "readyLabel", tone: "success", hint: "readyHint" },
  pending: { label: "pendingLabel", tone: "warning", hint: "pendingHint" },
  failed: { label: "failedLabel", tone: "danger", hint: "failedHint" },
} as const satisfies Readonly<
  Record<
    ProviderReadiness,
    {
      label: keyof typeof PROVIDERS_TEXT.messages;
      tone: BadgeTone;
      hint: keyof typeof PROVIDERS_TEXT.messages;
    }
  >
>;

/** A readiness in plain words, with its tone and meaning; a raw string for one this build does not know. */
export function providerReadiness(readiness: ProviderReadiness): ReadinessText {
  const t = getText(PROVIDERS_TEXT);
  if (typeof readiness === "string" && Object.hasOwn(READINESS, readiness)) {
    const known = READINESS[readiness];
    return { label: t(known.label), tone: known.tone, hint: t(known.hint) };
  }
  return {
    label: displayText(readiness),
    tone: "neutral",
    hint: t("unknownHint"),
  };
}

/** A facet a provider carries. */
export type ProviderFacet = ProviderDto["facets"][number];

/** Each facet's messages. */
const FACETS = {
  summon: { label: "facetSummonLabel", hint: "facetSummonHint" },
  execute: { label: "facetExecuteLabel", hint: "facetExecuteHint" },
} as const satisfies Readonly<
  Record<
    ProviderFacet,
    {
      label: keyof typeof PROVIDERS_TEXT.messages;
      hint: keyof typeof PROVIDERS_TEXT.messages;
    }
  >
>;

/** A facet in plain words, with its meaning; a raw string for one this build does not know. */
export function providerFacet(facet: ProviderFacet): {
  label: string;
  hint: string;
} {
  const t = getText(PROVIDERS_TEXT);
  if (typeof facet === "string" && Object.hasOwn(FACETS, facet)) {
    const known = FACETS[facet];
    return { label: t(known.label), hint: t(known.hint) };
  }
  return { label: displayText(facet), hint: t("facetUnknownHint") };
}

/**
 * Whose problem a failed preflight is: the config's or credentials' to fix,
 * the platform's for now, or the provider's own bug.
 */
const KIND = {
  misconfigured: "kindMisconfigured",
  auth: "kindAuth",
  transient: "kindTransient",
  throttled: "kindThrottled",
  quota: "kindQuota",
  conflict: "kindConflict",
} as const satisfies Readonly<
  Record<ProviderErrorKind, keyof typeof TEST_CONNECTION_TEXT.messages>
>;

/** Each check status's message and badge colour. */
const CHECK = {
  pass: { label: "checkPass", tone: "success" },
  warn: { label: "checkWarn", tone: "warning" },
  fail: { label: "checkFail", tone: "danger" },
} as const satisfies Readonly<
  Record<
    ProviderCheckStatus,
    { label: keyof typeof TEST_CONNECTION_TEXT.messages; tone: BadgeTone }
  >
>;

/** Whose problem a failure is, in a sentence; a raw string for a kind this build does not know. */
export function providerErrorKind(kind: ProviderErrorKind): string {
  const t = getText(TEST_CONNECTION_TEXT);
  return typeof kind === "string" && Object.hasOwn(KIND, kind)
    ? t(KIND[kind])
    : t("kindUnknown", { kind: displayText(kind) });
}

/** A check's status as a label and tone; a raw string for one this build does not know. */
export function providerCheck(status: ProviderCheckStatus): {
  label: string;
  tone: BadgeTone;
} {
  if (typeof status === "string" && Object.hasOwn(CHECK, status)) {
    const known = CHECK[status];
    return {
      label: getText(TEST_CONNECTION_TEXT)(known.label),
      tone: known.tone,
    };
  }
  return { label: displayText(status), tone: "neutral" };
}

/**
 * What "Test connection" found, in one line: passed, passed with warnings,
 * a failed check, a timeout, an invalid config, or a classified failure.
 */
export function validationSummary(result: ProviderValidationDto): string {
  const t = getText(TEST_CONNECTION_TEXT);
  if (result.error !== undefined) {
    const { kind, detail } = result.error;
    if (detail === "timeout") {
      return t("timedOut");
    }
    if (detail.startsWith("invalid config: ")) {
      return t("invalidConfig", {
        paths: detail.slice("invalid config: ".length),
      });
    }
    return t("failedWithDetail", {
      problem: providerErrorKind(kind),
      detail: displayText(detail),
    });
  }
  const failed = result.checks.filter((check) => check.status === "fail");
  const warned = result.checks.filter((check) => check.status === "warn");
  if (failed.length > 0) {
    return t("connectionFailed", {
      failed: failed.length,
      total: result.checks.length,
    });
  }
  if (warned.length > 0) {
    return t("connectedWarnings", { count: warned.length });
  }
  return result.checks.length === 0
    ? t("connected")
    : t("allPassed", { count: result.checks.length });
}
