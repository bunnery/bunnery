/**
 * The Sessions screen's form (idle-timeout plan §2, §9.4): the setting as
 * the person edits it, and its checks, which are the API's own
 * (`SessionPolicyBody`'s schema and `OperatorSessions.checkPolicy`), so the
 * screen refuses exactly what the API would and nothing more. The one rule
 * it cannot see is whether the host can check an unlock (`lock` without
 * `sessions.factors` and `verify`): the API's `422` says so next to the
 * choice.
 */
import type { Routes } from "../../api/routes.gen";
import { getText } from "../../../kit/i18n/context";
import { durationWords, parseDuration } from "../../session/duration";
import { SESSION_FORM_TEXT } from "./text";

/** `GET /session-policy`. */
export type SessionPolicyView = Routes["GET /session-policy"]["responses"][200];

/** The setting. */
export type SessionPolicyDto = SessionPolicyView["policy"];

/** What counts as activity. */
export type ActivityKind = SessionPolicyDto["activity"][number];

/** What unlocks a locked session. */
export type UnlockWith = SessionPolicyDto["unlockWith"];

/** A key of the form's messages. */
type FormKey = keyof typeof SESSION_FORM_TEXT.messages;

/** Every activity kind, in the order the screen lists them, with its label's and hint's message keys. */
export const ACTIVITY_CHOICES: readonly {
  readonly value: ActivityKind;
  readonly label: FormKey;
  readonly hint: FormKey;
}[] = [
  { value: "pointer", label: "pointer", hint: "pointerHint" },
  { value: "keyboard", label: "keyboard", hint: "keyboardHint" },
  { value: "scroll", label: "scroll", hint: "scrollHint" },
  { value: "navigation", label: "navigation", hint: "navigationHint" },
  { value: "read", label: "read", hint: "readHint" },
  { value: "write", label: "write", hint: "writeHint" },
];

/** What unlocks a locked session, in the form's order. */
const UNLOCK_ORDER = [
  "password",
  "totp",
  "password+totp",
  "totp-or-password",
] as const satisfies readonly UnlockWith[];

/**
 * Each setting of what unlocks a locked session, with its label's message
 * key: a key per value the API takes (the generated `UnlockWith`), so a value the API
 * gains fails the type-check until it has a label here and a choice in the
 * form. `totp-or-password` asks each operator for their authenticator code
 * when they have one set up, else for their password.
 */
const UNLOCK_LABELS: Readonly<Record<UnlockWith, FormKey>> = {
  password: "unlockPassword",
  totp: "unlockTotp",
  "password+totp": "unlockBoth",
  "totp-or-password": "unlockEither",
};

/** What unlocks a locked session, with its label's message key, in the form's order. */
export const UNLOCK_CHOICES: readonly {
  readonly value: UnlockWith;
  readonly label: FormKey;
}[] = UNLOCK_ORDER.map((value) => ({
  value,
  label: UNLOCK_LABELS[value],
}));

/** The API's bounds (`IDLE_LIMITS`): the timeout from 1 minute to 24 hours, the warning from 10 seconds. */
export const IDLE_BOUNDS = Object.freeze({
  minTimeoutMs: 60_000,
  maxTimeoutMs: 86_400_000,
  minWarnMs: 10_000,
});

/** The schema's length bounds of a duration's text. */
const TEXT_BOUNDS = { min: 2, max: 20 } as const;

/** The form as the person edits it. */
export interface SessionDraft {
  /** Whether the timeout is on. */
  enabled: boolean;
  /** How long someone may be inactive, as typed (`"15m"`). */
  timeout: string;
  /** How long before the end the popup shows, as typed (`"60s"`). */
  warnBefore: string;
  /** What counts as activity. */
  activity: ActivityKind[];
  /** What happens at the end. */
  onExpire: "logout" | "lock";
  /** What unlocks a locked session. */
  unlockWith: UnlockWith;
}

/** The fields a check can fail on. */
export type DraftField = "enabled" | "timeout" | "warnBefore" | "activity";

/** What is wrong with a draft, by field; empty when it can be saved. */
export type DraftProblems = Partial<Record<DraftField, string>>;

/** The draft of a stored setting. */
export function draftOf(policy: SessionPolicyDto): SessionDraft {
  return {
    enabled: policy.enabled,
    timeout: policy.timeout,
    warnBefore: policy.warnBefore,
    activity: [...policy.activity],
    onExpire: policy.onExpire,
    unlockWith: policy.unlockWith,
  };
}

/** A duration's text: its own problem, or its milliseconds. */
function readDuration(
  text: string,
  example: string,
): { ms: number } | { problem: string } {
  const t = getText(SESSION_FORM_TEXT);
  const trimmed = text.trim();
  if (trimmed === "") return { problem: t("durationMissing", { example }) };
  if (trimmed.length < TEXT_BOUNDS.min || trimmed.length > TEXT_BOUNDS.max)
    return {
      problem: t("durationLength", {
        min: TEXT_BOUNDS.min,
        max: TEXT_BOUNDS.max,
        example,
      }),
    };
  const ms = parseDuration(trimmed);
  return ms === null ? { problem: t("durationFormat", { example }) } : { ms };
}

/**
 * What is wrong with `draft`, by field, as the API would refuse it.
 * `maxIdle` is the server's ceiling (`null`: none); `words` writes a
 * length of time in words (English by default; the screen passes the
 * locale's).
 */
export function checkDraft(
  draft: SessionDraft,
  maxIdle: string | null,
  words: (ms: number) => string = durationWords,
): DraftProblems {
  const t = getText(SESSION_FORM_TEXT);
  const problems: DraftProblems = {};
  const ceilingMs = maxIdle === null ? null : parseDuration(maxIdle);
  if (ceilingMs !== null && !draft.enabled)
    problems.enabled = t("required", { max: maxIdle ?? "" });
  const timeout = readDuration(draft.timeout, "15m");
  let timeoutMs: number | null = null;
  if ("problem" in timeout) problems.timeout = timeout.problem;
  else if (
    timeout.ms < IDLE_BOUNDS.minTimeoutMs ||
    timeout.ms > IDLE_BOUNDS.maxTimeoutMs
  )
    problems.timeout = t("timeoutRange");
  else if (ceilingMs !== null && timeout.ms > ceilingMs)
    problems.timeout = t("timeoutCeiling", { max: maxIdle ?? "" });
  else timeoutMs = timeout.ms;
  const warn = readDuration(draft.warnBefore, "60s");
  if ("problem" in warn) problems.warnBefore = warn.problem;
  else if (warn.ms < IDLE_BOUNDS.minWarnMs)
    problems.warnBefore = t("warnShort");
  else if (timeoutMs !== null && warn.ms > timeoutMs / 2)
    problems.warnBefore = t("warnLong", { duration: words(timeoutMs / 2) });
  if (draft.activity.length === 0) problems.activity = t("activityMissing");
  return problems;
}

/** The setting to send for a draft that passed {@link checkDraft}. */
export function policyOf(draft: SessionDraft): SessionPolicyDto {
  return {
    enabled: draft.enabled,
    timeout: draft.timeout.trim(),
    warnBefore: draft.warnBefore.trim(),
    // In the screen's order, as the API stores them.
    activity: ACTIVITY_CHOICES.map((choice) => choice.value).filter((kind) =>
      draft.activity.includes(kind),
    ),
    onExpire: draft.onExpire,
    unlockWith: draft.unlockWith,
  };
}

/** Whether `draft` differs from the stored `policy`. */
export function isChanged(
  draft: SessionDraft,
  policy: SessionPolicyDto,
): boolean {
  const sent = policyOf(draft);
  const stored = policyOf(draftOf(policy));
  return JSON.stringify(sent) !== JSON.stringify(stored);
}
