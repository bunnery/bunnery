import type {
  JobDefaultBackoffType,
  JobDefaultKey,
} from "../../../../api/contract";
import type {
  JobDefaultBackoff,
  JobDefaultsBody,
  JobDefaultsDto,
  JobDefaultsValues,
  RetentionDto,
} from "../../../../api/types";
import {
  JOB_DEFAULT_BACKOFF_TYPES,
  JOB_DEFAULT_KEYS,
  JOB_DEFAULTS_BOUNDS,
} from "../../../../api/contract";
import { getText } from "../../../../../kit/i18n";
import { formatNumber } from "../../../../format";
import { formatMs } from "../../duration";
import { isOneOf } from "../../../../oneOf";
import { JOB_DEFAULTS_TEXT } from "./text";

/**
 * The job-defaults form's model: what each contract key edits as, the draft
 * the inputs hold, and the merge patch a save sends. Every list and bound
 * comes from the contract (`JOB_DEFAULT_KEYS`, `JOB_DEFAULT_BACKOFF_TYPES`,
 * `JOB_DEFAULTS_BOUNDS`); {@link KEY_KIND} is typed against `JobDefaultKey`,
 * so a key the contract adds fails to compile here until it has an editor.
 */

/** How one key is edited: a whole number, a backoff, or a retention. */
export type KeyKind = "number" | "backoff" | "retention";

/** The editor of each key the contract lets a queue store. */
export const KEY_KIND = {
  attempts: "number",
  backoff: "backoff",
  timeout: "number",
  priority: "number",
  removeOnComplete: "retention",
  removeOnFail: "retention",
  keepLogs: "number",
  keepStacktraces: "number",
} as const satisfies Readonly<Record<JobDefaultKey, KeyKind>>;

/** The keys edited as one whole number; each has its own `JOB_DEFAULTS_BOUNDS` entry. */
export type NumberKey = {
  [K in JobDefaultKey]: (typeof KEY_KIND)[K] extends "number" ? K : never;
}[JobDefaultKey];

/** The keys edited as a retention. */
export type RetentionKey = {
  [K in JobDefaultKey]: (typeof KEY_KIND)[K] extends "retention" ? K : never;
}[JobDefaultKey];

/** A message of {@link JOB_DEFAULTS_TEXT}. */
type JobDefaultsKey = keyof (typeof JOB_DEFAULTS_TEXT)["messages"];

/**
 * The keys of each option's label and one-line explanation, under its input
 * and in the summary: `t(KEY_TEXT[key].label)` with `JOB_DEFAULTS_TEXT`.
 */
export const KEY_TEXT = {
  attempts: { label: "attemptsLabel", hint: "attemptsHint" },
  backoff: { label: "backoffLabel", hint: "backoffHint" },
  timeout: { label: "timeoutLabel", hint: "timeoutHint" },
  priority: { label: "priorityLabel", hint: "priorityHint" },
  removeOnComplete: {
    label: "removeOnCompleteLabel",
    hint: "removeOnCompleteHint",
  },
  removeOnFail: { label: "removeOnFailLabel", hint: "removeOnFailHint" },
  keepLogs: { label: "keepLogsLabel", hint: "keepLogsHint" },
  keepStacktraces: {
    label: "keepStacktracesLabel",
    hint: "keepStacktracesHint",
  },
} as const satisfies Readonly<
  Record<JobDefaultKey, { label: JobDefaultsKey; hint: JobDefaultsKey }>
>;

/** The inclusive bounds of a number key, from the contract. */
export function numberBounds(key: NumberKey): { min: number; max: number } {
  return JOB_DEFAULTS_BOUNDS[key];
}

/** A backoff as the form holds it. */
export interface BackoffDraft {
  /** The strategy: one of `JOB_DEFAULT_BACKOFF_TYPES`. */
  type: JobDefaultBackoffType;
  /** Base delay, ms; `undefined` while the box is empty. */
  delay: number | undefined;
  /** Longest delay, ms; `undefined` for uncapped. */
  max: number | undefined;
  /** Fraction of each delay randomised, 0 … 1; `undefined` for none. */
  jitter: number | undefined;
}

/** What a retention does: keep forever (`false`), remove at once (`true`), or keep some. */
export type RetentionMode = "keep" | "remove" | "limit";

/** A retention as the form holds it. */
export interface RetentionDraft {
  /** Keep forever, remove at once, or keep up to a count and/or an age. */
  mode: RetentionMode;
  /** With `limit`: most jobs kept; `undefined` for no count. */
  count: number | undefined;
  /** With `limit`: oldest job kept, ms; `undefined` for no age. */
  ttl: number | undefined;
}

/** The form's value of each key. */
type DraftMap = {
  [K in JobDefaultKey]: (typeof KEY_KIND)[K] extends "number"
    ? number | undefined
    : (typeof KEY_KIND)[K] extends "backoff"
      ? BackoffDraft
      : RetentionDraft;
};

/** The form's value of one key. */
export type DraftOf<K extends JobDefaultKey> = DraftMap[K];

/** The value each key is stored as: what a save sends for it. */
type StoredMap = {
  [K in JobDefaultKey]: NonNullable<JobDefaultsBody[K]>;
};

/** The value to store for one key. */
export type StoredOf<K extends JobDefaultKey> = StoredMap[K];

/** A key marked "use the code value": the save sends `null` for it. */
export const USE_CODE = "code" as const;

/**
 * What has been edited: only keys the user touched are present, each with its
 * value or {@link USE_CODE}. An untouched key is left out of the patch.
 */
export type Draft = {
  [K in JobDefaultKey]?: DraftOf<K> | typeof USE_CODE;
};

/** The form's starting value of a backoff: a bare number is a fixed delay; a strategy that cannot be stored starts as `fixed`. */
export function backoffDraft(
  value: JobDefaultsValues["backoff"],
): BackoffDraft {
  if (typeof value === "number") {
    return { type: "fixed", delay: value, max: undefined, jitter: undefined };
  }
  return {
    // A strategy that may not be stored remotely starts as `fixed`.
    type: isOneOf(JOB_DEFAULT_BACKOFF_TYPES, value.type) ? value.type : "fixed",
    delay: value.delay,
    max: value.max,
    // A code value may say `jitter: true`, which a stored default cannot.
    jitter: typeof value.jitter === "number" ? value.jitter : undefined,
  };
}

/** The form's starting value of a retention. */
export function retentionDraft(value: RetentionDto): RetentionDraft {
  if (value === true) {
    return { mode: "remove", count: undefined, ttl: undefined };
  }
  if (value === false) {
    return { mode: "keep", count: undefined, ttl: undefined };
  }
  if (typeof value === "number") {
    return { mode: "limit", count: value, ttl: undefined };
  }
  return { mode: "limit", count: value.count, ttl: value.ttl };
}

/** Each key's form value, from the value the API sent. */
const DRAFT_OF: {
  [K in JobDefaultKey]: (value: JobDefaultsValues[K]) => DraftMap[K];
} = {
  attempts: (value) => value,
  backoff: backoffDraft,
  timeout: (value) => value,
  priority: (value) => value,
  removeOnComplete: retentionDraft,
  removeOnFail: retentionDraft,
  keepLogs: (value) => value,
  keepStacktraces: (value) => value,
};

/** The form's value of `key`, starting from a value the API sent. */
export function draftOf<K extends JobDefaultKey>(
  key: K,
  value: JobDefaultsValues[K],
): DraftOf<K> {
  const toDraft: (value: JobDefaultsValues[K]) => DraftMap[K] = DRAFT_OF[key];
  return toDraft(value);
}

/** Which field a whole number is, for its messages: a plain value when none of these. */
type WholeField = "delay" | "longestDelay" | "count" | "age" | "value";

/** Why a whole number is refused, or `undefined` when it is fine. */
function wholeProblem(
  value: number | undefined,
  bounds: { min: number; max: number },
  what: WholeField,
): string | undefined {
  const t = getText(JOB_DEFAULTS_TEXT);
  if (value === undefined) {
    return t("enterValue", { what });
  }
  if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    return t("wholeNumber", { what, min: bounds.min, max: bounds.max });
  }
  return undefined;
}

/** A key's value to store, or why the form cannot send it. */
export type Parsed<T> = { value: T } | { error: string };

/** The backoff to store, from the form. */
export function parseBackoff(draft: BackoffDraft): Parsed<JobDefaultBackoff> {
  const delayProblem = wholeProblem(
    draft.delay,
    JOB_DEFAULTS_BOUNDS.backoffDelay,
    "delay",
  );
  if (delayProblem) {
    return { error: delayProblem };
  }
  const delay = draft.delay!;
  if (draft.max !== undefined) {
    const maxProblem = wholeProblem(
      draft.max,
      JOB_DEFAULTS_BOUNDS.backoffMax,
      "longestDelay",
    );
    if (maxProblem) {
      return { error: maxProblem };
    }
    if (draft.max < delay) {
      return { error: getText(JOB_DEFAULTS_TEXT)("longestBelowDelay") };
    }
  }
  const jitterBounds = JOB_DEFAULTS_BOUNDS.backoffJitter;
  if (
    draft.jitter !== undefined &&
    !(draft.jitter >= jitterBounds.min && draft.jitter <= jitterBounds.max)
  ) {
    return {
      error: getText(JOB_DEFAULTS_TEXT)("jitterRange", jitterBounds),
    };
  }
  return {
    value: {
      type: draft.type,
      delay,
      ...(draft.max === undefined ? {} : { max: draft.max }),
      ...(draft.jitter === undefined ? {} : { jitter: draft.jitter }),
    },
  };
}

/** The retention to store, from the form. */
export function parseRetention(draft: RetentionDraft): Parsed<RetentionDto> {
  if (draft.mode === "keep") {
    return { value: false };
  }
  if (draft.mode === "remove") {
    return { value: true };
  }
  if (draft.count === undefined && draft.ttl === undefined) {
    return { error: getText(JOB_DEFAULTS_TEXT)("countOrAge") };
  }
  if (draft.count !== undefined) {
    const problem = wholeProblem(
      draft.count,
      JOB_DEFAULTS_BOUNDS.retentionCount,
      "count",
    );
    if (problem) {
      return { error: problem };
    }
  }
  if (draft.ttl !== undefined) {
    const problem = wholeProblem(
      draft.ttl,
      JOB_DEFAULTS_BOUNDS.retentionTtl,
      "age",
    );
    if (problem) {
      return { error: problem };
    }
  }
  return {
    value: {
      ...(draft.count === undefined ? {} : { count: draft.count }),
      ...(draft.ttl === undefined ? {} : { ttl: draft.ttl }),
    },
  };
}

/** A number key's value to store, from its form value. */
function numberParser(key: NumberKey) {
  return (draft: number | undefined): Parsed<number> => {
    const problem = wholeProblem(draft, numberBounds(key), "value");
    // `wholeProblem` refuses an empty box, so `draft` is set when it passes.
    return problem !== undefined || draft === undefined
      ? { error: problem ?? "" }
      : { value: draft };
  };
}

/** Each key's value to store, from its form value. */
const PARSE: {
  [K in JobDefaultKey]: (draft: DraftMap[K]) => Parsed<StoredMap[K]>;
} = {
  attempts: numberParser("attempts"),
  backoff: parseBackoff,
  timeout: numberParser("timeout"),
  priority: numberParser("priority"),
  removeOnComplete: parseRetention,
  removeOnFail: parseRetention,
  keepLogs: numberParser("keepLogs"),
  keepStacktraces: numberParser("keepStacktraces"),
};

/** The value to store for one key, from its form value. */
export function parseKey<K extends JobDefaultKey>(
  key: K,
  draft: DraftOf<K>,
): Parsed<StoredOf<K>> {
  const parse: (draft: DraftMap[K]) => Parsed<StoredMap[K]> = PARSE[key];
  return parse(draft);
}

/**
 * A value in one canonical form, so two spellings of one setting compare
 * equal: a bare-number backoff is a fixed delay, a bare-number retention a
 * count, and object keys are sorted with absent fields dropped.
 */
export function canonical<K extends JobDefaultKey>(
  key: K,
  value: StoredOf<K> | JobDefaultsValues[K],
): string {
  let normal: Comparable = value;
  if (KEY_KIND[key] === "backoff" && typeof value === "number") {
    normal = { type: "fixed", delay: value };
  } else if (KEY_KIND[key] === "retention" && typeof value === "number") {
    normal = { count: value };
  }
  if (typeof normal === "object") {
    const record = normal;
    return JSON.stringify(
      Object.fromEntries(
        Object.keys(record)
          .filter((name) => record[name] !== undefined)
          .sort()
          .map((name) => [name, record[name]]),
      ),
    );
  }
  return JSON.stringify(normal);
}

/** Any key's value, as {@link canonical} compares it. */
type Comparable =
  | number
  | boolean
  | Readonly<Record<string, string | number | boolean | undefined>>;

/** What a save would send, and what stops it. */
export interface PatchPlan {
  /** The merge patch: only changed keys, `null` for "use the code value", and `expectedSeq`. */
  body: JobDefaultsBody;
  /** The keys the patch changes, in `JOB_DEFAULT_KEYS` order. */
  changed: JobDefaultKey[];
  /** Why a key cannot be sent, by key; a save is refused while any is present. */
  errors: Partial<Record<JobDefaultKey, string>>;
}

/**
 * The merge patch for a draft, against the defaults it was edited from. A key
 * is sent only when its value differs from what a job gets now (`effective`);
 * "use the code value" sends `null`, and only for a key that is overridden
 * (otherwise it already is the code's). `expectedSeq` is the `seq` read, so a
 * save racing another answers 409 instead of overwriting it.
 */
export function planPatch(defaults: JobDefaultsDto, draft: Draft): PatchPlan {
  const plan: PatchPlan = { body: {}, changed: [], errors: {} };
  for (const key of JOB_DEFAULT_KEYS) {
    planKey(plan, defaults, draft, key);
  }
  plan.body.expectedSeq = defaults.seq;
  return plan;
}

/** Adds one key of a draft to a {@link PatchPlan}. */
function planKey<K extends JobDefaultKey>(
  plan: PatchPlan,
  defaults: JobDefaultsDto,
  draft: Draft,
  key: K,
): void {
  if (!(key in draft)) {
    return;
  }
  const edited: DraftOf<K> | typeof USE_CODE | undefined = draft[key];
  if (edited === USE_CODE) {
    if (defaults.overridden.includes(key)) {
      plan.body[key] = null;
      plan.changed.push(key);
    }
    return;
  }
  if (edited === undefined) {
    return;
  }
  const parsed = parseKey(key, edited);
  if ("error" in parsed) {
    plan.errors[key] = parsed.error;
    return;
  }
  if (
    canonical(key, parsed.value) !== canonical(key, defaults.effective[key])
  ) {
    plan.body[key] = parsed.value;
    plan.changed.push(key);
  }
}

/** A retention in words. */
function describeRetention(value: RetentionDto): string {
  const t = getText(JOB_DEFAULTS_TEXT);
  if (value === true) {
    return t("removedAtOnce");
  }
  if (value === false) {
    return t("keptForever");
  }
  if (typeof value === "number") {
    return t("newestKept", { count: Math.round(value) });
  }
  const { count, ttl } = value;
  if (count !== undefined && ttl !== undefined) {
    return t("keptCountAndAge", {
      count: Math.round(count),
      ttl: formatMs(ttl),
    });
  }
  if (count !== undefined) {
    return t("keptCount", { count: Math.round(count) });
  }
  return ttl === undefined
    ? t("keptForever")
    : t("keptAge", { ttl: formatMs(ttl) });
}

/** A backoff in words. */
function describeBackoff(value: JobDefaultsValues["backoff"]): string {
  const t = getText(JOB_DEFAULTS_TEXT);
  if (typeof value === "number") {
    return value === 0
      ? t("none")
      : t("backoffFixed", { delay: formatMs(value) });
  }
  const parts = [
    t("backoffTyped", {
      type: value.type ?? "fixed",
      delay: formatMs(value.delay ?? 0),
    }),
    value.max !== undefined && t("backoffAtMost", { max: formatMs(value.max) }),
    value.jitter === true && t("backoffJitter"),
    typeof value.jitter === "number" &&
      value.jitter > 0 &&
      t("backoffJitterPercent", { percent: Math.round(value.jitter * 100) }),
  ].filter(Boolean);
  return parts.join(", ");
}

/** Each key's value in words. */
const DESCRIBE: {
  [K in JobDefaultKey]: (value: JobDefaultsValues[K]) => string;
} = {
  attempts: formatNumber,
  backoff: describeBackoff,
  timeout: (value) =>
    value === 0 ? getText(JOB_DEFAULTS_TEXT)("none") : formatMs(value),
  priority: formatNumber,
  removeOnComplete: describeRetention,
  removeOnFail: describeRetention,
  keepLogs: (value) =>
    value === 0 ? getText(JOB_DEFAULTS_TEXT)("everyLine") : formatNumber(value),
  keepStacktraces: formatNumber,
};

/** One key's value in words, for the summary and the dialogs. */
export function describeValue<K extends JobDefaultKey>(
  key: K,
  value: JobDefaultsValues[K] | undefined,
): string {
  if (value === undefined) {
    return "—";
  }
  const describe: (value: JobDefaultsValues[K]) => string = DESCRIBE[key];
  return describe(value);
}
