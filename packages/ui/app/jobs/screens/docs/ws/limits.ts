import type { LimitInfo } from "@bunnery/ui/docs/embed";
import { getText } from "../../../../kit/i18n";
import { DOCS_WS_TEXT } from "../text";

/**
 * How the limits panel reads each `x-bun-jobs-limits` entry: a label, what it
 * means, and its unit. The vocabulary is this API's own; the rendering is the
 * package's (`wsFormat.formatLimit`), with this as its `limitsInfo`.
 */

/** A limit's label or meaning, among the WebSocket reference's messages. */
type LimitKey = Extract<
  keyof typeof DOCS_WS_TEXT.messages,
  `${string}Label` | `${string}Meaning`
>;

/**
 * A limit whose label and meaning are the messages at `label` and `meaning`,
 * read when they are shown, in the locale shown.
 */
function limit(
  label: LimitKey,
  meaning: LimitKey,
  unit: LimitInfo["unit"],
): LimitInfo {
  return {
    get label() {
      return getText(DOCS_WS_TEXT)(label);
    },
    get meaning() {
      return getText(DOCS_WS_TEXT)(meaning);
    },
    unit,
  };
}

/** The known limits. */
export const LIMIT_INFO: Readonly<Record<string, LimitInfo>> = {
  maxMessageBytes: /* @__PURE__ */ limit(
    "maxMessageBytesLabel",
    "maxMessageBytesMeaning",
    "bytes",
  ),
  messagesPerSecond: /* @__PURE__ */ limit(
    "messagesPerSecondLabel",
    "messagesPerSecondMeaning",
    "per-second",
  ),
  rateLimitBurst: /* @__PURE__ */ limit(
    "rateLimitBurstLabel",
    "rateLimitBurstMeaning",
    "count",
  ),
  rateLimitBreachWindowMs: /* @__PURE__ */ limit(
    "rateLimitBreachWindowMsLabel",
    "rateLimitBreachWindowMsMeaning",
    "ms",
  ),
  maxSubscriptions: /* @__PURE__ */ limit(
    "maxSubscriptionsLabel",
    "maxSubscriptionsMeaning",
    "count",
  ),
  maxChannelsPerFrame: /* @__PURE__ */ limit(
    "maxChannelsPerFrameLabel",
    "maxChannelsPerFrameMeaning",
    "count",
  ),
  maxConnections: /* @__PURE__ */ limit(
    "maxConnectionsLabel",
    "maxConnectionsMeaning",
    "count",
  ),
  heartbeatMs: /* @__PURE__ */ limit(
    "heartbeatMsLabel",
    "heartbeatMsMeaning",
    "ms",
  ),
  maxBufferedBytes: /* @__PURE__ */ limit(
    "maxBufferedBytesLabel",
    "maxBufferedBytesMeaning",
    "bytes",
  ),
  slowConsumerTimeoutMs: /* @__PURE__ */ limit(
    "slowConsumerTimeoutMsLabel",
    "slowConsumerTimeoutMsMeaning",
    "ms",
  ),
  coalesceProgressMs: /* @__PURE__ */ limit(
    "coalesceProgressMsLabel",
    "coalesceProgressMsMeaning",
    "ms",
  ),
};
