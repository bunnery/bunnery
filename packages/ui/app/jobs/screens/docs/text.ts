/** The jobs UI's API docs section: its landing page, and the HTTP and WebSocket references' frames. */
import { defineMessages } from "../../../kit/i18n";

/** The API docs landing page's and the HTTP reference's messages. */
export const DOCS_TEXT = defineMessages("jobs.docs", {
  /** The landing page's heading. */
  title: "API docs",
  /** The empty state's title when the API serves no document. */
  noneTitle: "No documentation",
  /** The empty state's description when the API serves no document. */
  noneDescription: "This API does not serve its OpenAPI or AsyncAPI documents.",
  /** The HTTP reference's card title on the landing page. */
  httpTitle: "HTTP API",
  /** What the HTTP reference holds, on the landing page. */
  httpDescription:
    "Every route, its parameters, request and response schemas, the permission it needs, and a panel to try it.",
  /** The link to the HTTP reference. */
  httpOpen: "Open the HTTP reference",
  /** The WebSocket reference's card title on the landing page. */
  wsTitle: "WebSocket API",
  /** What the WebSocket reference holds, on the landing page. */
  wsDescription:
    "The live-events socket: its channels, the messages on each, limits and close codes.",
  /** The link to the WebSocket reference. */
  wsOpen: "Open the WebSocket reference",
  /** The empty state's title when the API serves no OpenAPI document. */
  httpNoneTitle: "No HTTP documentation",
  /** The empty state's description when the API serves no OpenAPI document. */
  httpNoneDescription: "This API does not serve its OpenAPI document.",
  /** The spinner's label while the OpenAPI document loads. */
  httpLoading: "Loading the OpenAPI document",
  /** The error's heading when the OpenAPI document could not be read. */
  httpLoadFailed: "Could not load the OpenAPI document",
});

/** The WebSocket reference's messages: its frame, the Events console's notes, the name rule and the limits. */
export const DOCS_WS_TEXT = defineMessages("jobs.docsWs", {
  /** The reference's heading while it loads, fails or has nothing to show. */
  title: "WebSocket API",
  /** The empty state's title when the API was created without its socket. */
  noneTitle: "This API has no live-events socket",
  /** The empty state's description when the API was created without its socket. */
  noneDescription:
    "There is no AsyncAPI document to show: the API was created without its WebSocket, so the screens refresh by polling over HTTP.",
  /** The link back to the docs landing page. */
  back: "Back to the API docs",
  /** The error's heading when the AsyncAPI document could not be read. */
  loadFailed: "Could not load the AsyncAPI document",
  /** The spinner's label while the AsyncAPI document loads. */
  loading: "Loading the AsyncAPI document",
  /** The Events console's name, on the try-it cards. */
  console: "Events console",
  /**
   * Why the Events console cannot be opened from here; `permission` is the
   * permission's name, inside the `code` tag.
   */
  consoleUnavailable:
    "The Events console is not available here: it needs the API's socket, the <code>{permission}</code> permission and the manage screens.",
  /**
   * Why the Events console cannot open a channel; `channel` is the channel's
   * name and `mode` the API's mode, each inside a `code` tag.
   */
  consoleNoChannel:
    "The Events console has no channel <code>{channel}</code> in mode <code>{mode}</code>.",
  /** Why a queue or runner name is refused; `max` is the longest name allowed, in characters. */
  nameProblem:
    'Letters, digits, "_", "." and "-" only (not "." or ".."), at most {max, number}.',
  /** The name rule, said under a name field. */
  namePattern: 'Letters, digits, "_", "." and "-" only (not "." or "..").',
  /** A limit's label: the largest frame a client may send. */
  maxMessageBytesLabel: "Largest client frame",
  /** What the largest-frame limit means; the codes are the API's own, kept as they are. */
  maxMessageBytesMeaning:
    "A bigger frame is refused MESSAGE_TOO_LARGE, then the socket closes 1009.",
  /** A limit's label: the frames a client may send per second. */
  messagesPerSecondLabel: "Client frames per second",
  /** What the frames-per-second limit means; the code is the API's own, kept as it is. */
  messagesPerSecondMeaning:
    "The sustained rate; over it, a RATE_LIMITED error.",
  /** A limit's label: the rate limit's burst. */
  rateLimitBurstLabel: "Rate-limit burst",
  /** What the burst limit means. */
  rateLimitBurstMeaning:
    "Frames that may be sent at once before the rate applies.",
  /** A limit's label: the window two rate-limit breaches must fall in to close the socket. */
  rateLimitBreachWindowMsLabel: "Breach window",
  /** What the breach window means; the close code is the protocol's, kept as it is. */
  rateLimitBreachWindowMsMeaning:
    "A second rate-limit breach within it closes the socket 1008.",
  /** A limit's label: the channels one connection may hold. */
  maxSubscriptionsLabel: "Subscriptions per connection",
  /** What the subscriptions limit means; the code is the API's own, kept as it is. */
  maxSubscriptionsMeaning:
    "Channels one connection may hold; more are refused SUBSCRIPTION_LIMIT.",
  /** A limit's label: the channels one frame may list. */
  maxChannelsPerFrameLabel: "Channels per frame",
  /** What the channels-per-frame limit means. */
  maxChannelsPerFrameMeaning:
    "Channels one subscribe or unsubscribe may list: send more in several frames.",
  /** A limit's label: the open connections the API accepts. */
  maxConnectionsLabel: "Connections",
  /** What the connections limit means; the status and code are the API's own, kept as they are. */
  maxConnectionsMeaning:
    "Open connections the API accepts; the next upgrade is refused 429 CONNECTION_LIMIT.",
  /** A limit's label: the heartbeat interval. */
  heartbeatMsLabel: "Heartbeat",
  /** What the heartbeat interval means. */
  heartbeatMsMeaning: "How often a heartbeat is sent to an idle connection.",
  /** A limit's label: the unsent bytes a connection may have. */
  maxBufferedBytesLabel: "Send buffer",
  /** What the send-buffer limit means. */
  maxBufferedBytesMeaning:
    "Unsent bytes past which a connection is behind and stops receiving events.",
  /** A limit's label: how long a connection may stay behind. */
  slowConsumerTimeoutMsLabel: "Slow-consumer timeout",
  /** What the slow-consumer timeout means; the close code is the API's own, kept as it is. */
  slowConsumerTimeoutMsMeaning:
    "How long a connection may stay behind before it is closed 4008.",
  /** A limit's label: how a job's progress events are merged. */
  coalesceProgressMsLabel: "Progress coalescing",
  /** What progress coalescing means. */
  coalesceProgressMsMeaning:
    "A job's progress events are merged to at most one per interval.",
});
