/**
 * `@bunnery/security/analytics`: events and analytics (the
 * README's "Events and analytics").
 *
 * At an enforcement point:
 * - {@link createAnalyticsRecorder}: per-minute counters, exact refusals per
 *   subject per day, and each minute's top-K, in bounded memory;
 * - {@link createEventRing}: the decisions worth an event, sampled and
 *   capped; {@link createRedactor}: what of a request an event may keep;
 * - {@link analyticsHook}: the three on `createSecurity`'s `onDecision`;
 *   {@link analyticsSignalHook}: the recorder on its `onSignal`;
 *   {@link analyticsPartnerHook}: the recorder and the ring on
 *   `partnerVerification`'s `record`;
 * - {@link AgentEventBatch}: what an agent posts to `/agent/events` (its
 *   batcher is the agent's).
 *
 * At the control plane:
 * - {@link decodeEventBatch} and {@link ingestEventBatch}: a posted batch
 *   decoded within its bounds and stored once;
 * - {@link analyticsMaintenance}: rollups and retention, on a timer or a
 *   @bunnery/jobs schedule.
 */
import type { Decision } from "../engine/decision";
import type { RequestFacts } from "../engine/facts";
import type { CreateSecurityOptions } from "../engine/security";
import type { AnalyticsRecorder } from "./recorder";
import type { Redactor } from "./redact";
import type { EventRing } from "./ring";

export {
  type AgentEventBatch,
  decodeEventBatch,
  EVENT_BATCH_FORMAT,
  EVENT_BATCH_LIMITS,
  EventBatchError,
  ingestEventBatch,
} from "./batch";
export {
  type AnalyticsMaintenance,
  analyticsMaintenance,
  type AnalyticsMaintenanceOptions,
  DEFAULT_RETENTION,
  MAX_RETENTION,
  type MaintenanceReport,
} from "./maintenance";
export {
  ANALYTICS_METRICS,
  type AnalyticsRecord,
  type AnalyticsRecorder,
  type AnalyticsRecorderOptions,
  type AnalyticsRecorderStats,
  type AnalyticsSubjectKind,
  CAPTCHA_SCORE_BUCKETS,
  CRAWLER_OUTCOMES,
  createAnalyticsRecorder,
  type CrawlerOutcome,
  type DecisionExtras,
  LATENCY_BUCKETS_MS,
  LOGIN_FAILURE_MEMORY_MS,
  OTHER,
  REFUSING_ACTIONS,
  type SignalRecord,
} from "./recorder";
export {
  createRedactor,
  CREDENTIAL_HEADERS,
  looksLikeCredential,
  REDACTED,
  REDACTED_SEGMENT,
  REDACTION_LIMITS,
  type RedactionOptions,
  type Redactor,
  type RequestSample,
  type SampleInput,
  SENSITIVE_KEY_WORDS,
  SENSITIVE_PROFILES,
  TRUNCATED,
} from "./redact";
export {
  createEventRing,
  DEFAULT_EVENT_CAPS,
  type EventCap,
  type EventCaps,
  type EventExtras,
  type EventRing,
  type EventRingOptions,
  type OfferResult,
} from "./ring";
export { SpaceSaving, type SpaceSavingEntry } from "./spaceSaving";
export {
  analyticsPartnerHook,
  type AnalyticsPartnerHookOptions,
} from "./partners";

/** What {@link analyticsHook} feeds. */
export interface AnalyticsHookOptions {
  /** The counters. */
  readonly recorder: AnalyticsRecorder;
  /** The events. */
  readonly ring: EventRing;
  /** The redaction of each event's sample. Default: none kept (no `sample`). */
  readonly redactor?: Redactor;
}

/**
 * `createSecurity({ onSignal })`'s analytics: each signal counted by
 * the recorder (challenge answers, CAPTCHA checks, sign-in outcomes,
 * identifier-pattern hits), from the keys the engine resolved.
 */
export function analyticsSignalHook(options: {
  /** The recorder. */
  readonly recorder: Pick<AnalyticsRecorder, "recordSignal">;
}): NonNullable<CreateSecurityOptions["onSignal"]> {
  return (event, facts, subject, detail) => {
    options.recorder.recordSignal(event, {
      ...(facts.routeKey === undefined ? {} : { route: facts.routeKey }),
      subject: {
        ...(subject.ip === undefined ? {} : { ip: subject.ip }),
        ...(subject.username === undefined
          ? {}
          : { username: subject.username }),
      },
      ...(detail?.pattern === undefined ? {} : { pattern: detail.pattern }),
      ...(detail?.crawler === undefined ? {} : { crawler: detail.crawler }),
      ...(detail?.captcha === undefined ? {} : { captcha: detail.captcha }),
      ...(detail?.captchaReason === undefined
        ? {}
        : { captchaReason: detail.captchaReason }),
      ...(detail?.captchaScore === undefined
        ? {}
        : { captchaScore: detail.captchaScore }),
      ...(detail?.captchaAction === undefined
        ? {}
        : { captchaAction: detail.captchaAction }),
    });
  };
}

/**
 * `createSecurity({ onDecision })`'s analytics: each decision counted, and
 * offered to the ring with a redacted sample of what the facts hold (the
 * method, the path or the route's template, the query, the headers; never a
 * body, which the facts do not carry).
 */
export function analyticsHook(
  options: AnalyticsHookOptions,
): (decision: Decision, facts: RequestFacts) => void {
  const { recorder, ring, redactor } = options;
  return (decision, facts) => {
    const route = facts.routeKey;
    recorder.recordDecision(decision, route === undefined ? {} : { route });
    const template = route?.replace(/^\S+\s+/, "");
    ring.offer(decision, {
      ...(route === undefined ? {} : { route }),
      ...(redactor === undefined
        ? {}
        : {
            sample: redactor.sample({
              method: facts.method,
              path: facts.rawPath,
              ...(facts.query === undefined ? {} : { query: facts.query }),
              ...(template === undefined ? {} : { routeTemplate: template }),
              ...(facts.profile === undefined
                ? {}
                : { profile: facts.profile }),
              headers: facts.headers,
            }),
          }),
    });
  };
}
