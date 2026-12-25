/**
 * The WebSocket reference's main pane for one item: a channel (with its
 * try-it when a console is given), an operation, or a message (with its
 * payload and, for an event, its try-it).
 *
 * The try-it deep-links a console the host app injects as {@link WsConsole}
 * (the jobs UI passes its Events console); a standalone viewer passes none
 * and no try-it renders.
 */
import type { ReactNode } from "react";
import type { SpecDocument } from "../../../api/docs";
import type { PermissionProbe } from "../permissions";
import type { LimitInfo } from "./format";
import type {
  WsAddressOptions,
  WsChannel,
  WsDoc,
  WsMessage,
  WsOperation,
} from "./model";
import { useState } from "react";
import { Badge } from "../../../../kit/components/Badge";
import { Card } from "../../../../kit/components/Card";
import { CopyButton } from "../../../../kit/components/CopyButton";
import { Field } from "../../../../kit/components/Field";
import { TextInput } from "../../../../kit/components/inputs";
import { JsonView } from "../../../../kit/components/JsonView";
import { KeyValue } from "../../../../kit/components/KeyValue";
import { Table } from "../../../../kit/components/Table";
import { Link } from "../../../router";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";
import { Prose, SchemaTree } from "../schema";
import { InlineText } from "./InlineText";
import {
  channelEventTypes,
  channelPermissions,
  channelsCarrying,
  channelSubscribable,
  eventPayloadSchema,
  exampleEventPayload,
  fillAddress,
  itemPath,
  operationsOn,
  operationsUsing,
  parameterProblem,
  parameterSchemas,
  tryProblems,
} from "./model";
import { CloseCodesPanel, LimitsPanel, RefusalsPanel } from "./panels";
import { PayloadSchema } from "./PayloadSchema";

/** The WebSocket reference's panes: a channel, an operation, a message, their try-it. */
const ITEMS_TEXT = defineMessages("docs.ws.items", {
  /** The badge after a permission's name, when the caller's permissions are not known. */
  permission: "permission",
  /** The badge after a permission this UI does not know. */
  unknownAction: "Not an action this UI knows",
  /** The badge after a permission the caller holds. */
  have: "You have this",
  /** The badge after a permission the caller lacks. */
  lack: "You lack this",
  /** In place of a list of links with nothing in it. */
  none: "None.",
  /** Why the try-it cannot open the host's console; `{console}` is its name. */
  consoleUnavailable: "The {console} is not available here.",
  /** The try-it card's heading. */
  tryIt: "Try it",
  /** What the channel try-it does; `{console}` is the console's name. */
  tryChannel:
    "{types, plural, =0 {Opens the {console} subscribed to this channel.} other {Opens the {console} subscribed to this channel, showing the # event types it carries.}}",
  /** A channel parameter's example value. */
  parameterPlaceholder: "e.g. emails",
  /** The address the try-it will subscribe to; the tag wraps it, or the prompt below while it is incomplete. */
  channelLine: "Channel: <value>{address}</value>",
  /** In place of the address while a parameter is empty. */
  fillEvery: "fill in every parameter",
  /** The button that opens the console; `{console}` is its name. */
  openIn: "Open in the {console}",
  /** Why the console cannot open a filled address; the tag wraps it. */
  cannotOpen: "The {console} cannot open <code>{address}</code>.",
  /** The badge after a channel's title. */
  channel: "channel",
  /** The label of the connection's path. */
  path: "Path",
  /** The label of a channel's address. */
  address: "Address",
  /** The hint under the connection's path. */
  pathHint: "The socket itself: control messages travel here.",
  /** The hint under a channel's address. */
  addressHint:
    "A logical channel: subscribe with this name over the connection.",
  /** The label of the HTTP method that upgrades the connection. */
  upgrade: "Upgrade",
  /** The label of the permissions a channel needs. */
  permissions: "{count, plural, one {Permission} other {Permissions}}",
  /** The heading and table name of a channel's parameters. */
  parameters: "Parameters",
  /** A column of the parameters table. */
  name: "Name",
  /** A column of the parameters table. */
  description: "Description",
  /** A column of the parameters table: the values allowed. */
  value: "Value",
  /** The accessible name of a parameter's schema; `{placeholder}` is its place in the address, in braces. */
  parameterSchema: "Schema of {placeholder}",
  /** In place of a schema for a parameter that takes any text. */
  anyString: "Any string",
  /** The heading of the operations on a channel, or carrying a message. */
  operations: "Operations",
  /** The heading of the messages on a channel. */
  messagesHeading: "Messages ({count, number})",
  /** The badge after an operation's title. */
  operation: "operation",
  /** The label of an operation's direction. */
  direction: "Direction",
  /** A message the client sends to the server. */
  toServer: "client → server",
  /** A message the server sends to the client. */
  toClient: "server → client",
  /** The label of the channels a message travels on, or an operation's channel. */
  channels: "{count, plural, one {Channel} other {Channels}}",
  /** The label of the permission an operation needs. */
  operationPermission: "Permission",
  /** The label of a summary. */
  summary: "Summary",
  /** The heading of the messages a send operation sends. */
  sends: "Sends",
  /** The heading of the messages a receive operation receives. */
  receives: "Receives",
  /** The heading of an operation's reply. */
  reply: "Reply",
  /** Where the reply comes; the tag wraps the reply channel's address. */
  replyOn: "The server answers on <link>{address}</link> with one of:",
  /** The badge after an event message's title; `{kind}` is the document's own word for it. */
  eventBadge: "{kind} event",
  /** The badge after a control message's title. */
  controlBadge: "control message",
  /** The label of a message's content type. */
  contentType: "Content type",
  /** The heading of an event's own payload. */
  eventPayload: "Event payload",
  /** What an event's payload is; `event.payload` is the field's path, kept as it is. */
  eventPayloadHint:
    "<code>event.payload</code>: what this {kind} event says. It arrives inside the envelope below.",
  /** The accessible name of an event's payload schema. */
  payloadOf: "Payload of {name}",
  /** The heading of an event's whole frame. */
  fullEnvelope: "Full envelope",
  /** The heading of a control message's payload. */
  payload: "Payload",
  /** The accessible name of a message's schema. */
  schemaOf: "Schema of {name}",
  /** The heading of a message's examples. */
  examples: "{count, plural, one {Example} other {Examples}}",
  /** An event the document puts on no channel. */
  noChannel: "No channel in this document carries it.",
  /** What the event try-it does; `{console}` is the console's name, the tag wraps the event's type. */
  tryEvent:
    "Opens the {console} on every {kind}, showing only <code>{type}</code> events.",
  /** The event try-it's button. */
  watch: "Watch {type} events",
  /** An example's name, when the document gives none. */
  exampleNumbered: "Example {number}",
  /** The copy button on an example. */
  copyJson: "Copy JSON",
  /** The copy button's accessible name. */
  copyExample: "Copy example {name} as JSON",
  /** The accessible name of an example's event payload; `event.payload` is kept as it is. */
  examplePayload: "event.payload of {name}",
  /** Above the whole frame of an event example. */
  wholeFrame: "The whole frame",
  /** The accessible name of an example's frame. */
  example: "Example {name}",
});

/** Wraps a message's `<code>` tag. */
const code = (node: ReactNode) => <code>{node}</code>;

/** The try-it's address, filled in. */
const filledAddress = (node: ReactNode) => (
  <code data-testid="ws-try-address">{node}</code>
);

/** The try-it's prompt in place of an incomplete address. */
const muted = (node: ReactNode) => <span className="muted">{node}</span>;

/** A message's tag as code linking `to`. */
const linkedCode = (to: string) => (node: ReactNode) => (
  <Link to={to}>
    <code>{node}</code>
  </Link>
);

/**
 * A console the try-it cards deep-link (the jobs UI's Events console). The
 * link builders answer `null` when the console cannot open what was asked.
 */
export interface WsConsole {
  /** Whether the console can be opened at all. */
  available: boolean;
  /** Its name in the UI copy ("Events console"). */
  label: string;
  /** Why it cannot be opened, shown when `available` is false. Defaults to a generic sentence. */
  unavailableReason?: ReactNode;
  /** Why a filled channel still cannot open, when the link builder said no. Defaults to a generic sentence. */
  noChannelReason?: (channel: string) => ReactNode;
  /** The link subscribing the console to `channel`, filtered to `types` (`[]` would be all of them). */
  channelLink: (channel: string, types: readonly string[]) => string | null;
  /** The link opening the console on an event message's channel, filtered to its type. */
  messageLink: (message: WsMessage, doc: WsDoc) => string | null;
}

/** Options of the panes, threaded from {@link WsReference}. */
export interface WsPaneOptions {
  /** The console the try-it cards open, when the host has one. */
  console?: WsConsole;
  /** Answers "does the caller hold this permission" (the have/lack markers). */
  probe?: PermissionProbe;
  /** The host's contract for the try-it's address fields. */
  address?: WsAddressOptions;
  /** The docs section's path within the host app ("" for a standalone viewer). */
  pathBase?: string;
}

/** A permission with a have/lack marker when a probe is given, plain otherwise. */
export function PermissionMarker({
  action,
  probe,
}: {
  action: string;
  probe?: PermissionProbe;
}) {
  const t = useText(ITEMS_TEXT);
  if (probe === undefined) {
    return (
      <span
        className="ws-permission"
        data-testid={`ws-permission-${action}`}
      >
        <code>{action}</code> <Badge tone="neutral">{t("permission")}</Badge>
      </span>
    );
  }
  const held = probe(action);
  return (
    <span
      className="ws-permission"
      data-testid={`ws-permission-${action}`}
      data-has={held === undefined ? "unknown" : String(held)}
    >
      <code>{action}</code>{" "}
      {held === undefined ? (
        <Badge tone="neutral">{t("unknownAction")}</Badge>
      ) : (
        <Badge tone={held ? "success" : "danger"}>
          {held ? t("have") : t("lack")}
        </Badge>
      )}
    </span>
  );
}

/** Links to items by slug. */
function ItemLinks({
  items,
  pathBase = "",
  empty,
}: {
  items: readonly {
    /** The item's slug. */
    slug: string;
    /** Its label. */
    label: string;
  }[];
  /** The docs section's path within the host app. */
  pathBase?: string;
  /** What an empty list reads. Defaults to the `docs.ws.items.none` message, "None." in English. */
  empty?: string;
}) {
  const t = useText(ITEMS_TEXT);
  if (items.length === 0) {
    return <span className="muted">{empty ?? t("none")}</span>;
  }
  return (
    <ul className="ws-links">
      {items.map((item) => (
        <li key={item.slug}>
          <Link to={itemPath(item.slug, "", pathBase)}>
            <code>{item.label}</code>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Why "try it" is not offered, when the console is not available. */
function ConsoleUnavailable({ console: target }: { console: WsConsole }) {
  const t = useText(ITEMS_TEXT);
  return (
    <p
      className="muted"
      data-testid="ws-try-unavailable"
    >
      {target.unavailableReason ?? (
        <>{t("consoleUnavailable", { console: target.label })}</>
      )}
    </p>
  );
}

/** Props of {@link ChannelTryIt}. */
interface ChannelTryItProps {
  /** The document. */
  doc: WsDoc;
  /** The channel family. */
  channel: WsChannel;
  /** The console to open. */
  console: WsConsole;
  /** The host's contract for the address fields. */
  address?: WsAddressOptions;
}

/** Try a channel: fill its address, then open the console subscribed to it. */
function ChannelTryIt({
  doc,
  channel,
  console: target,
  address,
}: ChannelTryItProps) {
  const t = useText(ITEMS_TEXT);
  const [values, setValues] = useState<Record<string, string>>({});
  if (!target.available) {
    return (
      <Card title={t("tryIt")}>
        <ConsoleUnavailable console={target} />
      </Card>
    );
  }
  const filled = fillAddress(
    channel.address,
    values,
    parameterSchemas(channel.parameters),
    address,
  );
  const types = channelEventTypes(doc, channel);
  const link = filled === null ? null : target.channelLink(filled, types);
  const problems = tryProblems(channel, values, address);
  return (
    <Card title={t("tryIt")}>
      <div
        className="ws-try"
        data-testid="ws-try-channel"
      >
        <p className="muted">
          {t("tryChannel", { console: target.label, types: types.length })}
        </p>
        {channel.parameters.length > 0 && (
          <div className="ws-try-fields">
            {channel.parameters.map((parameter) => {
              const value = values[parameter.name] ?? "";
              const problem = parameterProblem(
                parameter.name,
                value,
                parameter.schema,
                address,
              );
              return (
                <Field
                  key={parameter.name}
                  label={parameter.name}
                  hint={
                    parameter.description && (
                      <InlineText text={parameter.description} />
                    )
                  }
                  error={problem}
                >
                  <TextInput
                    placeholder={t("parameterPlaceholder")}
                    value={value}
                    onChange={(next) =>
                      setValues((current) => ({
                        ...current,
                        [parameter.name]: next,
                      }))
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                </Field>
              );
            })}
          </div>
        )}
        <p className="ws-try-channel">
          {t.rich("channelLine", {
            address: filled ?? t("fillEvery"),
            value: filled === null ? muted : filledAddress,
          })}
        </p>
        {link === null ? (
          <>
            <span
              className="btn btn-primary ws-disabled"
              aria-disabled="true"
              aria-describedby={`ws-try-reason-${channel.key}`}
              data-testid="ws-try-disabled"
            >
              {t("openIn", { console: target.label })}
            </span>
            <ul
              className="ws-try-reason muted"
              id={`ws-try-reason-${channel.key}`}
              data-testid="ws-try-reason"
            >
              {problems.length > 0 ? (
                problems.map((problem) => <li key={problem}>{problem}</li>)
              ) : (
                <li>
                  {target.noChannelReason?.(filled ?? channel.address) ?? (
                    <>
                      {t.rich("cannotOpen", {
                        console: target.label,
                        address: filled ?? channel.address,
                        code,
                      })}
                    </>
                  )}
                </li>
              )}
            </ul>
          </>
        ) : (
          <Link
            to={link}
            className="btn btn-primary"
            data-testid="ws-try-link"
          >
            {t("openIn", { console: target.label })}
          </Link>
        )}
      </div>
    </Card>
  );
}

/** Props of {@link ChannelPane}. */
interface ChannelPaneProps extends WsPaneOptions {
  /** The document, read. */
  doc: WsDoc;
  /** The raw document, for `$ref`s in parameter schemas. */
  root: SpecDocument;
  /** The channel. */
  channel: WsChannel;
  /** Labels and meanings for the limits, when the embedding viewer knows them. */
  limitsInfo?: Readonly<Record<string, LimitInfo>>;
}

/** A channel: address, parameters, operations, messages, permission and try-it. */
export function ChannelPane({
  doc,
  root,
  channel,
  limitsInfo,
  console: target,
  probe,
  address,
  pathBase,
}: ChannelPaneProps) {
  const t = useText(ITEMS_TEXT);
  const operations = operationsOn(doc, channel.key);
  const permissions = channelPermissions(doc, channel.key);
  const messages = channel.messages.map((key) => {
    const message = doc.messages.find((candidate) => candidate.key === key);
    return { slug: message?.slug ?? `message-${key}`, label: key };
  });
  return (
    <div
      className="ws-pane"
      data-testid={`ws-pane-${channel.slug}`}
    >
      <Card
        title={
          <>
            {channel.title} <Badge tone="info">{t("channel")}</Badge>
          </>
        }
      >
        <KeyValue
          items={[
            {
              label: channel.isConnection ? t("path") : t("address"),
              value: (
                <code data-testid="ws-channel-address">{channel.address}</code>
              ),
              hint: channel.isConnection ? t("pathHint") : t("addressHint"),
            },
            channel.bindingMethod !== undefined && {
              label: t("upgrade"),
              value: <code>{channel.bindingMethod}</code>,
            },
            permissions.length > 0 && {
              label: t("permissions", { count: permissions.length }),
              value: (
                <span className="ws-permissions">
                  {permissions.map((action) => (
                    <PermissionMarker
                      key={action}
                      action={action}
                      probe={probe}
                    />
                  ))}
                </span>
              ),
            },
          ]}
        />
        {channel.description && <Prose text={channel.description} />}
      </Card>
      {channel.parameters.length > 0 && (
        <Card title={t("parameters")}>
          <Table label={t("parameters")}>
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("description")}</th>
                <th scope="col">{t("value")}</th>
              </tr>
            </thead>
            <tbody>
              {channel.parameters.map((parameter) => (
                <tr key={parameter.name}>
                  <td>
                    <code>{`{${parameter.name}}`}</code>
                  </td>
                  <td>
                    {parameter.description && (
                      <InlineText text={parameter.description} />
                    )}
                  </td>
                  <td data-testid={`ws-parameter-schema-${parameter.name}`}>
                    {parameter.schema ? (
                      <SchemaTree
                        schema={parameter.schema}
                        root={root}
                        label={t("parameterSchema", {
                          placeholder: `{${parameter.name}}`,
                        })}
                      />
                    ) : (
                      <span className="muted">{t("anyString")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <Card title={t("operations")}>
        <ItemLinks
          items={operations.map((operation) => ({
            slug: operation.slug,
            label: `${operation.action ?? "?"} ${operation.key}`,
          }))}
          pathBase={pathBase}
        />
      </Card>
      <Card title={t("messagesHeading", { count: messages.length })}>
        <ItemLinks
          items={messages}
          pathBase={pathBase}
        />
      </Card>
      {/* Only a channel there is something to subscribe to, and only with a console: the connection has no try-it. */}
      {target !== undefined && channelSubscribable(channel) && (
        <ChannelTryIt
          key={channel.key}
          doc={doc}
          channel={channel}
          console={target}
          address={address}
        />
      )}
      {channel.isConnection && doc.limits && (
        <LimitsPanel
          limits={doc.limits}
          extensionKey={doc.extensionKeys.limits}
          limitsInfo={limitsInfo}
        />
      )}
      {channel.isConnection && doc.closeCodes.length > 0 && (
        <CloseCodesPanel doc={doc} />
      )}
      {channel.isConnection && doc.refusals.length > 0 && (
        <RefusalsPanel doc={doc} />
      )}
    </div>
  );
}

/** Message links for ids, labelled by id. */
function messageLinks(doc: WsDoc, ids: readonly string[]) {
  return ids.map((key) => ({
    slug:
      doc.messages.find((message) => message.key === key)?.slug ??
      `message-${key}`,
    label: key,
  }));
}

/** An operation: direction, channel, messages, reply and permission. */
export function OperationPane({
  doc,
  operation,
  probe,
  pathBase,
}: WsPaneOptions & {
  doc: WsDoc;
  operation: WsOperation;
}) {
  const t = useText(ITEMS_TEXT);
  const channel = doc.channels.find(
    (candidate) => candidate.key === operation.channel,
  );
  const replyChannel = doc.channels.find(
    (candidate) => candidate.key === operation.reply?.channel,
  );
  return (
    <div
      className="ws-pane"
      data-testid={`ws-pane-${operation.slug}`}
    >
      <Card
        title={
          <>
            {operation.title} <Badge tone="accent">{t("operation")}</Badge>
          </>
        }
      >
        <KeyValue
          items={[
            {
              label: t("direction"),
              value: operation.action && (
                <span data-testid="ws-operation-action">
                  <Badge
                    tone={operation.action === "send" ? "info" : "success"}
                  >
                    {operation.action}
                  </Badge>{" "}
                  {operation.action === "send" ? t("toServer") : t("toClient")}
                </span>
              ),
            },
            {
              label: t("channels", { count: 1 }),
              value: channel && (
                <Link to={itemPath(channel.slug, "", pathBase)}>
                  <code>{channel.address}</code>
                </Link>
              ),
            },
            operation.permission !== undefined && {
              label: t("operationPermission"),
              value: (
                <PermissionMarker
                  action={operation.permission}
                  probe={probe}
                />
              ),
            },
            operation.summary !== undefined && {
              label: t("summary"),
              value: <InlineText text={operation.summary} />,
            },
          ]}
        />
      </Card>
      <Card title={operation.action === "send" ? t("sends") : t("receives")}>
        <ItemLinks
          items={messageLinks(doc, operation.messages)}
          pathBase={pathBase}
        />
      </Card>
      {operation.reply && (
        <Card title={t("reply")}>
          <div data-testid="ws-operation-reply">
            <p className="muted">
              {t.rich("replyOn", {
                address:
                  replyChannel?.address ?? operation.reply.channel ?? "?",
                link: replyChannel
                  ? linkedCode(itemPath(replyChannel.slug, "", pathBase))
                  : code,
              })}
            </p>
            <ItemLinks
              items={messageLinks(doc, operation.reply.messages)}
              pathBase={pathBase}
            />
          </div>
        </Card>
      )}
    </div>
  );
}

/** Props of {@link MessagePane}. */
interface MessagePaneProps extends WsPaneOptions {
  /** The document, read. */
  doc: WsDoc;
  /** The raw document, for `$ref`s. */
  root: SpecDocument;
  /** The message. */
  message: WsMessage;
}

/** A message: name, summary, where it travels, its payload schema, examples and (for an event) try-it. */
export function MessagePane({
  doc,
  root,
  message,
  console: target,
  pathBase,
}: MessagePaneProps) {
  const t = useText(ITEMS_TEXT);
  const channels = channelsCarrying(doc, message.key);
  const operations = operationsUsing(doc, message.key);
  const eventPayload = message.event
    ? eventPayloadSchema(message.payload, root)
    : undefined;
  const link =
    target !== undefined && message.event !== null
      ? target.messageLink(message, doc)
      : null;
  return (
    <div
      className="ws-pane"
      data-testid={`ws-pane-${message.slug}`}
    >
      <Card
        title={
          <>
            {message.title ?? message.name}{" "}
            <Badge tone={message.event ? "success" : "neutral"}>
              {message.event
                ? t("eventBadge", { kind: message.event.kind })
                : t("controlBadge")}
            </Badge>
          </>
        }
      >
        <KeyValue
          items={[
            {
              label: t("name"),
              value: <code data-testid="ws-message-name">{message.name}</code>,
            },
            message.summary !== undefined && {
              label: t("summary"),
              value: <InlineText text={message.summary} />,
            },
            message.contentType !== undefined && {
              label: t("contentType"),
              value: <code>{message.contentType}</code>,
            },
            {
              label: t("channels", { count: channels.length }),
              value: (
                <ItemLinks
                  items={channels.map((channel) => ({
                    slug: channel.slug,
                    label: channel.address,
                  }))}
                  pathBase={pathBase}
                />
              ),
            },
            {
              label: t("operations"),
              value: (
                <ItemLinks
                  items={operations.map((operation) => ({
                    slug: operation.slug,
                    label: operation.key,
                  }))}
                  pathBase={pathBase}
                />
              ),
            },
          ]}
        />
      </Card>
      {message.event && eventPayload !== undefined && (
        <Card
          title={t("eventPayload")}
          className="ws-highlight"
        >
          <p className="muted">
            {t.rich("eventPayloadHint", { kind: message.event.kind, code })}
          </p>
          <div data-testid="ws-event-payload">
            <PayloadSchema
              schema={eventPayload}
              root={root}
              label={t("payloadOf", { name: message.name })}
            />
          </div>
        </Card>
      )}
      <Card title={message.event ? t("fullEnvelope") : t("payload")}>
        <div data-testid="ws-message-payload">
          <PayloadSchema
            schema={message.payload}
            root={root}
            label={t("schemaOf", { name: message.name })}
            depth={message.event ? 1 : 2}
          />
        </div>
      </Card>
      {message.examples.length > 0 && (
        <Card title={t("examples", { count: message.examples.length })}>
          {message.examples.map((example, index) => (
            <MessageExample
              // eslint-disable-next-line react/no-array-index-key -- the document's examples, in its order
              key={index}
              example={example}
              index={index}
              isEvent={message.event !== null}
            />
          ))}
        </Card>
      )}
      {message.event && target !== undefined && (
        <Card title={t("tryIt")}>
          {!target.available ? (
            <ConsoleUnavailable console={target} />
          ) : link === null ? (
            <p className="muted">{t("noChannel")}</p>
          ) : (
            <div className="ws-try">
              <p className="muted">
                {t.rich("tryEvent", {
                  console: target.label,
                  kind: message.event.kind,
                  type: message.event.type,
                  code,
                })}
              </p>
              <Link
                to={link}
                className="btn btn-primary"
                data-testid="ws-try-link"
              >
                {t("watch", { type: message.event.type })}
              </Link>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/** Props of {@link MessageExample}. */
interface MessageExampleProps {
  /** The example, as the document gives it. */
  example: WsMessage["examples"][number];
  /** Its position, naming it when it has no name. */
  index: number;
  /** Whether the message is an event frame (so its `event.payload` is shown first). */
  isEvent: boolean;
}

/**
 * One message example: its name and summary, then the frame. For an event,
 * the frame's `event.payload` (what the event says) comes first, open and
 * highlighted, and the whole frame below it; the copy button copies the
 * whole frame, exactly as it travels.
 */
function MessageExample({ example, index, isEvent }: MessageExampleProps) {
  const t = useText(ITEMS_TEXT);
  const name = example.name ?? t("exampleNumbered", { number: index + 1 });
  const eventPayload = isEvent
    ? exampleEventPayload(example.payload)
    : undefined;
  return (
    <div
      className="ws-example"
      data-testid="ws-example"
    >
      <div className="ws-example-head">
        <strong data-testid="ws-example-name">{name}</strong>
        <CopyButton
          text={() => JSON.stringify(example.payload, null, 2)}
          label={t("copyJson")}
          ariaLabel={t("copyExample", { name })}
        />
      </div>
      {example.summary && (
        <p
          className="muted"
          data-testid="ws-example-summary"
        >
          <InlineText text={example.summary} />
        </p>
      )}
      {eventPayload !== undefined && (
        <div
          className="ws-example-event ws-highlight"
          data-testid="ws-example-event-payload"
        >
          <p className="muted">
            <code>event.payload</code>
          </p>
          <JsonView
            value={eventPayload}
            label={t("examplePayload", { name })}
            expandDepth={4}
          />
        </div>
      )}
      <div data-testid="ws-example-frame">
        {eventPayload !== undefined && (
          <p className="muted">{t("wholeFrame")}</p>
        )}
        <JsonView
          value={example.payload}
          label={t("example", { name })}
          expandDepth={eventPayload !== undefined ? 1 : 2}
        />
      </div>
    </div>
  );
}
