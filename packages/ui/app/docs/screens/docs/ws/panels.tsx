/**
 * The WebSocket reference's panels read from the document's extensions and
 * header: the server and its security, `<prefix>-limits`,
 * `<prefix>-close-codes` and `<prefix>-upgrade-refusals`.
 */
import type { ReactNode } from "react";
import type { Text } from "../../../../kit/i18n/context";
import type { LimitInfo } from "./format";
import type { WsDoc, WsLimits } from "./model";
import { Badge } from "../../../../kit/components/Badge";
import { Card } from "../../../../kit/components/Card";
import { KeyValue } from "../../../../kit/components/KeyValue";
import { PageHeader } from "../../../../kit/components/PageHeader";
import { Table } from "../../../../kit/components/Table";
import { formatNumber } from "../../../format";
import { Prose } from "../schema";
import { formatLimit, formatMs } from "./format";
import { InlineText } from "./InlineText";
import { subprotocolSource } from "./model";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";

/** The WebSocket reference's panels: the server, its security, limits, close codes and refusals. */
const PANELS_TEXT = defineMessages("docs.ws.panels", {
  /** The server card's heading. */
  server: "Server",
  /** In place of the server when the document names none. */
  noServer: "The document names no server.",
  /** The label of the server's URL. */
  url: "URL",
  /** The label of the server's host. */
  host: "Host",
  /** The host is a template the server fills in. */
  hostTemplate:
    "A template: the document served over HTTP fills in the request's own host.",
  /** The host is a template, with its default. */
  hostTemplateDefault:
    "A template: the document served over HTTP fills in the request's own host (default {host}).",
  /** The host comes from the request. */
  hostRequest:
    "Taken from the request that fetched this document: the host you reached the API on.",
  /** The label of the server's path. */
  path: "Path",
  /** The label of the server's protocol. */
  protocol: "Protocol",
  /** The hint under the protocol; `wss` is kept as it is. */
  protocolHint: "wss when the API was reached over HTTPS.",
  /** The label of the subprotocol. */
  subprotocol: "Subprotocol",
  /** In place of the subprotocol when the document states none. */
  notStated: "Not stated",
  /** Where the subprotocol came from, when the document gave it; `Sec-WebSocket-Protocol` is a header, kept as it is. */
  subprotocolOptional:
    "<from>{source}</from>. Optional: offer it in Sec-WebSocket-Protocol, or offer none. Offering others without it may be refused.",
  /** Where the subprotocol came from, otherwise. */
  subprotocolSource: "<from>{source}</from>.",
  /** The label of the server's description. */
  about: "About",
  /** The security card's heading. */
  security: "Security",
  /** When the document declares no security scheme. */
  noSecurity:
    "No security schemes are declared. The host application decides, on the upgrade and on each subscription; a browser sends its cookies with the upgrade.",
  /** Before the security requirements. */
  satisfy:
    "{count, plural, one {The connection must satisfy:} other {The connection must satisfy any one of:}}",
  /** The accessible name of the list of requirements. */
  requirements: "Security requirements",
  /** Between two schemes that are needed together. */
  and: " and ",
  /** A scheme's scopes, after its name. */
  scopes: " (scopes: {scopes})",
  /** Why a requirement naming several schemes is read from an extension; the tag wraps the extension's name. */
  conjunctive:
    "AsyncAPI 3 can list only one scheme per requirement, so a requirement naming several is only in <code>{key}</code>, which is what this list shows: every scheme within one requirement is needed together.",
  /** Stands in for the security extension's name when the document gives none. */
  securityExtension: "the security extension",
  /** The accessible name of the schemes table. */
  schemes: "Security schemes",
  /** A column of the schemes table. */
  scheme: "Scheme",
  /** A column of the schemes table. */
  type: "Type",
  /** A column of the schemes table: whether a browser can send it. */
  inBrowser: "In a browser",
  /** A scheme a browser can send. */
  canSend: "Can be sent.",
  /** Replay is off. */
  replayOff: "Off: a resume after a reconnect always reports a gap.",
  /** Replay is not in the document. */
  replayNotStated: "Not stated.",
  /** Replay keeps a number of events. */
  replaySize: "Keeps the last {size} events.",
  /** Replay keeps events up to an age. */
  replayAge: "Keeps at most {age} old.",
  /** Replay keeps a number of events up to an age. */
  replayBoth: "Keeps the last {size} events, at most {age} old.",
  /** Replay is on, with no bound stated. */
  replayOn: "On.",
  /** The limits card's heading and table name. */
  limits: "Limits",
  /** Above the limits. */
  limitsIntro: "What one connection is held to.",
  /** Above the limits, with the extension they were read from. */
  limitsIntroKey: "What one connection is held to (<code>{key}</code>).",
  /** A column of the limits table. */
  limit: "Limit",
  /** A column of the limits table. */
  value: "Value",
  /** A column of the limits table. */
  meaning: "Meaning",
  /** The replay row's name. */
  replay: "Replay",
  /** The replay row's value when it is off; the document's own word. */
  off: "off",
  /** The replay row's size; `size` is the document's field, kept as it is. */
  replayValueSize: "size {size}",
  /** The replay row's age; `maxAgeMs` is the document's field, kept as it is. */
  replayValueAge: "maxAgeMs {age}",
  /** The replay row's meaning, then the setting in words. */
  replayMeaning: "The events kept for a resume. {setting}",
  /** The close codes card's heading and table name. */
  closeCodes: "Close codes",
  /** Above the close codes. */
  closeIntro: "How an open connection is closed.",
  /** Above the close codes, with the extension they were read from. */
  closeIntroKey: "How an open connection is closed (<code>{key}</code>).",
  /** A column of the close codes and refusals tables. */
  code: "Code",
  /** A column of the close codes table. */
  name: "Name",
  /** A column of the close codes and refusals tables. */
  when: "When",
  /** The refusals card's heading and table name. */
  refusals: "Upgrade refusals",
  /** Above the refusals; the tag wraps the problem's field. */
  refusalsIntro:
    "An upgrade can be refused before any socket exists, with an ordinary HTTP response whose body is a problem carrying <code>code</code>.",
  /** Above the refusals, with the extension they were read from. */
  refusalsIntroKey:
    "An upgrade can be refused before any socket exists, with an ordinary HTTP response whose body is a problem carrying <code>code</code> (<code>{key}</code>).",
  /** Why a browser cannot see a refusal; `WebSocket` is the browser's API, the strong tag wraps the close code. */
  refusal1006:
    "A browser never sees these: its <code>WebSocket</code> exposes no status or body for a refused upgrade, only a close with code <strong>1006</strong> (abnormal closure). To tell them apart, make the same request over HTTP, or read the server's logs.",
  /** A column of the refusals table. */
  status: "Status",
  /** A column of the refusals table. */
  contentType: "Content type",
  /** A column of the refusals table. */
  headers: "Headers",
  /** The badge with the API's version. */
  version: "v{version}",
  /** Below the page title: what kind of reference this is. */
  kind: "WebSocket API (AsyncAPI 3.0)",
  /** The summary of the document's description. */
  aboutSocket: "About this socket",
});

/** The panels' text function. */
type PanelsText = Text<typeof PANELS_TEXT.messages>;

/** Wraps a message's `<code>` tag. */
const code = (node: ReactNode) => <code>{node}</code>;

/** Where the subprotocol was read from, marked for the tests. */
const sourceTag = (node: ReactNode) => (
  <span data-testid="ws-subprotocol-source">{node}</span>
);

/** Wraps a message's `<strong>` tag. */
const strong = (node: ReactNode) => <strong>{node}</strong>;

/** The server: its URL, host, path, protocol and subprotocol. */
export function ServerPanel({ doc }: { doc: WsDoc }) {
  const t = useText(PANELS_TEXT);
  const { server, subprotocol } = doc;
  return (
    <Card title={t("server")}>
      {server === null ? (
        <p className="muted">{t("noServer")}</p>
      ) : (
        <KeyValue
          items={[
            {
              label: t("url"),
              value: server.url && (
                <code data-testid="ws-server-url">{server.url}</code>
              ),
            },
            {
              label: t("host"),
              value: <code>{server.host}</code>,
              hint: server.hostIsTemplate
                ? server.hostDefault
                  ? t("hostTemplateDefault", { host: server.hostDefault })
                  : t("hostTemplate")
                : t("hostRequest"),
            },
            {
              label: t("path"),
              value: server.pathname && <code>{server.pathname}</code>,
            },
            {
              label: t("protocol"),
              value: server.protocol && <code>{server.protocol}</code>,
              hint: t("protocolHint"),
            },
            {
              label: t("subprotocol"),
              value:
                subprotocol.value === undefined ? (
                  <span
                    className="muted"
                    data-testid="ws-subprotocol"
                  >
                    {t("notStated")}
                  </span>
                ) : (
                  <code data-testid="ws-subprotocol">{subprotocol.value}</code>
                ),
              hint: t.rich(
                subprotocol.fromDocument
                  ? "subprotocolOptional"
                  : "subprotocolSource",
                {
                  source: subprotocolSource(doc),
                  from: sourceTag,
                },
              ),
            },
            server.description !== undefined && {
              label: t("about"),
              value: server.description,
            },
          ]}
        />
      )}
    </Card>
  );
}

/** Security: every requirement (any one suffices), and each scheme with what a browser cannot send. */
export function SecurityPanel({ doc }: { doc: WsDoc }) {
  const t = useText(PANELS_TEXT);
  const { requirements, securitySchemes, conjunctive } = doc;
  return (
    <Card title={t("security")}>
      <div data-testid="ws-security">
        {requirements.length === 0 ? (
          <p className="muted">{t("noSecurity")}</p>
        ) : (
          <>
            <p>{t("satisfy", { count: requirements.length })}</p>
            <ul
              className="ws-requirements"
              aria-label={t("requirements")}
            >
              {requirements.map((requirement) => {
                const key = requirement
                  .map((part) => `${part.scheme}:${part.scopes.join(",")}`)
                  .join("+");
                return (
                  <li key={key}>
                    {requirement.map((part, index) => (
                      <span key={part.scheme}>
                        {index > 0 && <strong>{t("and")}</strong>}
                        <code>{part.scheme}</code>
                        {part.scopes.length > 0 && (
                          <span className="muted">
                            {t("scopes", { scopes: part.scopes.join(", ") })}
                          </span>
                        )}
                      </span>
                    ))}
                  </li>
                );
              })}
            </ul>
            {conjunctive && (
              <p
                className="ws-note"
                data-testid="ws-security-conjunctive"
              >
                {t.rich("conjunctive", {
                  key: doc.extensionKeys.security ?? t("securityExtension"),
                  code,
                })}
              </p>
            )}
            <Table label={t("schemes")}>
              <thead>
                <tr>
                  <th scope="col">{t("scheme")}</th>
                  <th scope="col">{t("type")}</th>
                  <th scope="col">{t("inBrowser")}</th>
                </tr>
              </thead>
              <tbody>
                {securitySchemes.map((scheme) => (
                  <tr
                    key={scheme.name}
                    data-testid={`ws-scheme-${scheme.name}`}
                  >
                    <td>
                      <code>{scheme.name}</code>
                      {scheme.description && (
                        <div className="muted">{scheme.description}</div>
                      )}
                    </td>
                    <td>
                      {scheme.type}
                      {scheme.detail && (
                        <div className="muted">{scheme.detail}</div>
                      )}
                    </td>
                    <td>
                      {scheme.note ? (
                        <span className="ws-note">
                          <InlineText text={scheme.note} />
                        </span>
                      ) : (
                        <span className="muted">{t("canSend")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </div>
    </Card>
  );
}

/** The replay setting in words. */
function replayText(replay: WsLimits["replay"], t: PanelsText): string {
  if (replay === false) {
    return t("replayOff");
  }
  if (replay === undefined) {
    return t("replayNotStated");
  }
  const size =
    replay.size === undefined ? undefined : formatNumber(replay.size);
  const age =
    replay.maxAgeMs === undefined ? undefined : formatMs(replay.maxAgeMs);
  if (size !== undefined && age !== undefined) {
    return t("replayBoth", { size, age });
  }
  if (size !== undefined) return t("replaySize", { size });
  if (age !== undefined) return t("replayAge", { age });
  return t("replayOn");
}

/** `<prefix>-limits`: what a connection is held to. */
export function LimitsPanel({
  limits,
  extensionKey,
  limitsInfo,
}: {
  /** The limits, read. */
  limits: WsLimits;
  /** The extension's full key (e.g. `x-bun-jobs-limits`), when one was read. */
  extensionKey?: string;
  /** Labels, meanings and units per limit name; the name's suffix decides the unit without one. */
  limitsInfo?: Readonly<Record<string, LimitInfo>>;
}) {
  const t = useText(PANELS_TEXT);
  return (
    <Card title={t("limits")}>
      <p className="muted">
        {extensionKey === undefined
          ? t("limitsIntro")
          : t.rich("limitsIntroKey", { key: extensionKey, code })}
      </p>
      <Table
        label={t("limits")}
        className="ws-table"
      >
        <thead>
          <tr>
            <th scope="col">{t("limit")}</th>
            <th scope="col">{t("value")}</th>
            <th scope="col">{t("meaning")}</th>
          </tr>
        </thead>
        <tbody>
          {limits.values.map(([name, value]) => (
            <tr
              key={name}
              data-testid={`ws-limit-${name}`}
            >
              <td>
                {limitsInfo?.[name]?.label ?? name}
                <div className="muted">
                  <code>{name}</code>
                </div>
              </td>
              <td className="ws-value">
                {formatLimit(name, value, limitsInfo?.[name])}
              </td>
              <td>{limitsInfo?.[name]?.meaning ?? ""}</td>
            </tr>
          ))}
          <tr data-testid="ws-limit-replay">
            <td>
              {t("replay")}
              <div className="muted">
                <code>replay</code>
              </div>
            </td>
            <td className="ws-value">
              {limits.replay === false
                ? t("off")
                : limits.replay === undefined
                  ? "—"
                  : [
                      limits.replay.size !== undefined &&
                        t("replayValueSize", {
                          size: formatNumber(limits.replay.size),
                        }),
                      limits.replay.maxAgeMs !== undefined &&
                        t("replayValueAge", {
                          age: formatMs(limits.replay.maxAgeMs),
                        }),
                    ]
                      .filter(Boolean)
                      .join(", ")}
            </td>
            <td>
              {t("replayMeaning", { setting: replayText(limits.replay, t) })}
            </td>
          </tr>
        </tbody>
      </Table>
    </Card>
  );
}

/** `<prefix>-close-codes`: why an open connection is closed. */
export function CloseCodesPanel({ doc }: { doc: WsDoc }) {
  const t = useText(PANELS_TEXT);
  return (
    <Card title={t("closeCodes")}>
      <p className="muted">
        {doc.extensionKeys.closeCodes === undefined
          ? t("closeIntro")
          : t.rich("closeIntroKey", {
              key: doc.extensionKeys.closeCodes,
              code,
            })}
      </p>
      <Table
        label={t("closeCodes")}
        className="ws-table"
      >
        <thead>
          <tr>
            <th scope="col">{t("code")}</th>
            <th scope="col">{t("name")}</th>
            <th scope="col">{t("when")}</th>
          </tr>
        </thead>
        <tbody>
          {doc.closeCodes.map((entry) => (
            <tr
              key={`${entry.code}-${entry.name}`}
              data-testid={`ws-close-${entry.code}`}
            >
              <td className="ws-value">{entry.code}</td>
              <td>
                <code>{entry.name}</code>
              </td>
              <td>
                <InlineText text={entry.description} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

/** `<prefix>-upgrade-refusals`: how an upgrade is refused before a socket exists. */
export function RefusalsPanel({ doc }: { doc: WsDoc }) {
  const t = useText(PANELS_TEXT);
  return (
    <Card title={t("refusals")}>
      <p className="muted">
        {doc.extensionKeys.upgradeRefusals === undefined
          ? t.rich("refusalsIntro", { code })
          : t.rich("refusalsIntroKey", {
              key: doc.extensionKeys.upgradeRefusals,
              code,
            })}
      </p>
      <p
        className="ws-note"
        data-testid="ws-refusal-1006"
      >
        {t.rich("refusal1006", { code, strong })}
      </p>
      <Table
        label={t("refusals")}
        className="ws-table"
      >
        <thead>
          <tr>
            <th scope="col">{t("status")}</th>
            <th scope="col">{t("code")}</th>
            <th scope="col">{t("when")}</th>
            <th scope="col">{t("contentType")}</th>
            <th scope="col">{t("headers")}</th>
          </tr>
        </thead>
        <tbody>
          {doc.refusals.map((entry) => (
            <tr
              key={`${entry.status}-${entry.code}`}
              data-testid={`ws-refusal-${entry.code}`}
            >
              <td className="ws-value">
                <Badge tone={entry.status >= 500 ? "danger" : "warning"}>
                  {entry.status}
                </Badge>
              </td>
              <td>
                <code>{entry.code}</code>
              </td>
              <td>
                <InlineText text={entry.description} />
              </td>
              <td>{entry.contentType && <code>{entry.contentType}</code>}</td>
              <td>
                {Object.keys(entry.headers).length === 0 ? (
                  <span className="muted">—</span>
                ) : (
                  Object.entries(entry.headers).map(([name, value]) => (
                    <div key={name}>
                      <code>
                        {name}: {value}
                      </code>
                    </div>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

/** The document's header: title, version and description. */
export function DocHeader({ doc }: { doc: WsDoc }) {
  const t = useText(PANELS_TEXT);
  return (
    <>
      <PageHeader
        title={doc.title}
        badges={
          doc.version && (
            <Badge
              tone="neutral"
              title="info.version"
            >
              {t("version", { version: doc.version })}
            </Badge>
          )
        }
        description={t("kind")}
      />
      {doc.description && (
        <details className="ws-description">
          <summary>{t("aboutSocket")}</summary>
          <Prose text={doc.description} />
        </details>
      )}
    </>
  );
}
