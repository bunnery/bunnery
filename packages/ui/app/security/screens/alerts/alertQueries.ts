/** The alerts screens' types and query keys. */
import type { JsonObject, JsonValue } from "@bunnery/contract";
import type {
  AlertCondition,
  AlertMetric,
} from "@bunnery/security/control/contract";
import type { Routes } from "../../api/routes.gen";
import {
  numberOf,
  objectOf,
  oneOf,
  stringOf,
  stringRecordOf,
  stringsOf,
} from "../../json";

/** An alert rule. */
export type AlertRuleDto =
  Routes["GET /alerts/rules"]["responses"][200]["items"][number];
/** A channel (its URL as scheme and host, never its secret). */
export type AlertChannelDto =
  Routes["GET /alerts/channels"]["responses"][200]["items"][number];
/** One delivery try. */
export type AlertDeliveryDto =
  Routes["GET /alerts/deliveries"]["responses"][200]["items"][number];
/** A dead letter. */
export type AlertDeadLetterDto =
  Routes["GET /alerts/dead-letters"]["responses"][200]["items"][number];
/** An alert open now. */
export type OpenAlertDto =
  Routes["GET /alerts/open"]["responses"][200]["items"][number];
/**
 * What a rule watches: the contract's type (the document declares it as
 * an object the control plane checks, so the generated type is open).
 */
export type AlertConditionDto = AlertCondition;

/** The alerts screens' query keys (all under `alerts`). */
export const alertKeys = {
  /** The alerts open now. */
  open: () => ["alerts", "open"] as const,
  /** A page of rules. */
  rules: (cursor: string | undefined, limit: number) =>
    ["alerts", "rules", cursor ?? null, limit] as const,
  /** One rule. */
  rule: (id: string) => ["alerts", "rule", id] as const,
  /** A page of channels. */
  channels: (cursor: string | undefined, limit: number) =>
    ["alerts", "channels", cursor ?? null, limit] as const,
  /** Every channel, for a rule's picker (the first 200). */
  channelChoices: () => ["alerts", "channelChoices"] as const,
  /** One channel. */
  channel: (id: string) => ["alerts", "channel", id] as const,
  /** A page of the delivery log. */
  deliveries: (channel: string, cursor: string | undefined, limit: number) =>
    ["alerts", "deliveries", channel, cursor ?? null, limit] as const,
  /** A page of dead letters. */
  deadLetters: (channel: string, cursor: string | undefined, limit: number) =>
    ["alerts", "deadLetters", channel, cursor ?? null, limit] as const,
};

/** `value`'s metric and dimensions, when it names a metric. */
function readMetric(value: JsonObject): AlertMetric | undefined {
  const metric = stringOf(value.metric);
  if (metric === undefined) return undefined;
  if (value.dims === undefined) return { metric };
  const dims = stringRecordOf(value.dims);
  return dims === undefined ? undefined : { metric, dims };
}

/** `value` when it is a whole condition of the kind `type` names, else `undefined`. */
export function readAlertCondition(
  value: JsonValue | undefined,
): AlertConditionDto | undefined {
  const object = objectOf(value);
  if (object === undefined) return undefined;
  const windowMs = numberOf(object.windowMs);
  const amount = numberOf(object.value);
  const groupBy = stringOf(object.groupBy);
  const prefix = stringOf(object.prefix);
  switch (object.type) {
    case "threshold":
    case "rate": {
      const metric = readMetric(object);
      if (metric === undefined || windowMs === undefined) return undefined;
      if (amount === undefined) return undefined;
      return object.type === "rate"
        ? { ...metric, type: "rate", windowMs, value: amount }
        : {
            ...metric,
            type: "threshold",
            windowMs,
            value: amount,
            ...(groupBy === undefined ? {} : { groupBy }),
            ...(prefix === undefined ? {} : { prefix }),
          };
    }
    case "baseline": {
      const metric = readMetric(object);
      const total = objectOf(object.total);
      const totalMetric = total === undefined ? undefined : readMetric(total);
      const baselineDays = numberOf(object.baselineDays);
      const factor = numberOf(object.factor);
      const minimum = numberOf(object.minimum);
      if (metric === undefined || totalMetric === undefined) return undefined;
      if (windowMs === undefined || baselineDays === undefined)
        return undefined;
      if (factor === undefined || minimum === undefined) return undefined;
      return {
        ...metric,
        type: "baseline",
        total: totalMetric,
        windowMs,
        baselineDays,
        factor,
        minimum,
      };
    }
    case "banStorm": {
      if (windowMs === undefined || amount === undefined) return undefined;
      const source = oneOf(["auto", "manual"], object.source);
      if (object.source !== undefined && source === undefined) return undefined;
      return {
        type: "banStorm",
        windowMs,
        value: amount,
        ...(source === undefined ? {} : { source }),
      };
    }
    case "sustained": {
      const metric = readMetric(object);
      const hours = numberOf(object.hours);
      if (metric === undefined || hours === undefined) return undefined;
      return {
        ...metric,
        type: "sustained",
        hours,
        ...(groupBy === undefined ? {} : { groupBy }),
      };
    }
    case "agentSilent": {
      const afterMs = numberOf(object.afterMs);
      return afterMs === undefined
        ? undefined
        : { type: "agentSilent", afterMs };
    }
    case "agentWarning": {
      const kinds = stringsOf(object.kinds);
      const maxAgeMs = numberOf(object.maxAgeMs);
      if (kinds === undefined) return undefined;
      return {
        type: "agentWarning",
        kinds,
        ...(maxAgeMs === undefined ? {} : { maxAgeMs }),
      };
    }
    default:
      return undefined;
  }
}

/**
 * A rule's condition as the contract types it: the API answers only
 * conditions its rule engine accepted, which the document declares as an
 * open object, so it is read here; `undefined` for one this UI does not know
 * (a kind a newer control plane added).
 */
export function ruleCondition(
  rule: AlertRuleDto,
): AlertConditionDto | undefined {
  return readAlertCondition(rule.condition);
}

/** `metric`'s members as JSON. */
function metricJson(metric: AlertMetric): JsonObject {
  return {
    metric: metric.metric,
    ...(metric.dims === undefined ? {} : { dims: { ...metric.dims } }),
  };
}

/** `condition` as the JSON object the API takes. */
export function conditionJson(condition: AlertConditionDto): JsonObject {
  switch (condition.type) {
    case "threshold":
      return {
        ...metricJson(condition),
        type: condition.type,
        windowMs: condition.windowMs,
        value: condition.value,
        ...(condition.groupBy === undefined
          ? {}
          : { groupBy: condition.groupBy }),
        ...(condition.prefix === undefined ? {} : { prefix: condition.prefix }),
      };
    case "rate":
      return {
        ...metricJson(condition),
        type: condition.type,
        windowMs: condition.windowMs,
        value: condition.value,
      };
    case "baseline":
      return {
        ...metricJson(condition),
        type: condition.type,
        total: metricJson(condition.total),
        windowMs: condition.windowMs,
        baselineDays: condition.baselineDays,
        factor: condition.factor,
        minimum: condition.minimum,
      };
    case "banStorm":
      return {
        type: condition.type,
        windowMs: condition.windowMs,
        value: condition.value,
        ...(condition.source === undefined ? {} : { source: condition.source }),
      };
    case "sustained":
      return {
        ...metricJson(condition),
        type: condition.type,
        hours: condition.hours,
        ...(condition.groupBy === undefined
          ? {}
          : { groupBy: condition.groupBy }),
      };
    case "agentSilent":
      return { type: condition.type, afterMs: condition.afterMs };
    case "agentWarning":
      return {
        type: condition.type,
        kinds: [...condition.kinds],
        ...(condition.maxAgeMs === undefined
          ? {}
          : { maxAgeMs: condition.maxAgeMs }),
      };
  }
}

/** A severity's badge tone. */
export const SEVERITY_TONE = {
  info: "info",
  warning: "warning",
  critical: "danger",
} as const;
