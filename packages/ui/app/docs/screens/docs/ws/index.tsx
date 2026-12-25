/**
 * The WebSocket API reference (AsyncAPI 3.0): `/ws` and `/ws/:item` under the
 * mount. The document is loaded by the viewer (`../viewer.tsx`); the pure
 * reading of it is in `model.ts`, the per-item panes in `items.tsx`, the
 * extension panels in `panels.tsx`.
 */
import type { KeyboardEvent, ReactNode } from "react";
import type { SpecDocument } from "../../../api/docs";
import type { PermissionProbe } from "../permissions";
import type { LimitInfo } from "./format";
import type { WsConsole, WsPaneOptions } from "./items";
import type { WsAddressOptions, WsNavGroup } from "./model";
import { useMemo, useRef } from "react";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { Field } from "../../../../kit/components/Field";
import { TextInput } from "../../../../kit/components/inputs";
import { arrowTarget } from "../../../../kit/components/listKeys";
import { Link } from "../../../router";
import { useParams, useQueryParam } from "../../../routing";
import { SEARCH_SHORTCUT } from "../../../shortcuts";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";
import { ChannelPane, MessagePane, OperationPane } from "./items";
import {
  filterGroups,
  itemPath,
  navGroups,
  readWsDoc,
  selectItem,
} from "./model";
import {
  CloseCodesPanel,
  DocHeader,
  LimitsPanel,
  RefusalsPanel,
  SecurityPanel,
  ServerPanel,
} from "./panels";
import { WS_MODEL_TEXT } from "./text";

/** The WebSocket reference page's words: its sidebar and missing item. */
const WS_TEXT = defineMessages("docs.ws.page", {
  /** The accessible name of the sidebar. */
  label: "WebSocket reference",
  /** The search's label. */
  search: "Search",
  /** The search's example text. */
  searchPlaceholder: "Channel, message, code…",
  /** In place of the list when the search matches nothing. */
  noMatch: "Nothing matches “{query}”.",
  /** The heading when the address names an item the document lacks. */
  noItemTitle: "No such item",
  /** The description below that heading; the tags wrap the item's name and the link back. */
  noItemBody:
    "This document has nothing called <code>{slug}</code>. <link>Back to the connection</link>.",
  /** The accessible name of the selected item's pane. */
  selected: "Selected item",
});

/** Wraps a message's `<code>` tag. */
const code = (node: ReactNode) => <code>{node}</code>;

/** A message's `<link>` tag, linking `to`. */
const linkTo = (to: string) => (node: ReactNode) => <Link to={to}>{node}</Link>;

/** The sidebar's group headings in words, by the model's (English) title. */
const GROUP_TITLES: Readonly<
  Record<string, keyof typeof WS_MODEL_TEXT.messages>
> = {
  Connection: "groupConnection",
  Channels: "groupChannels",
  Operations: "groupOperations",
  "Control messages": "groupControl",
  "Event messages": "groupEvents",
};

/** The connection panels' entries in words, by their slug's kind. */
const PANEL_LABELS: Readonly<
  Record<string, keyof typeof WS_MODEL_TEXT.messages>
> = {
  limits: "limits",
  "close-codes": "closeCodes",
  "upgrade-refusals": "refusals",
};

/** Props of {@link WsSidebar}. */
interface WsSidebarProps {
  /** The groups, before searching. */
  groups: readonly WsNavGroup[];
  /** The selected slug. */
  selected: string;
  /** The search (`?q=`). */
  query: string;
  /** Sets the search. */
  onQuery: (query: string) => void;
  /** The docs section's path within the host app ("" for a standalone viewer). */
  pathBase: string;
}

/** The sidebar: a search box, then the connection's panels, channels, operations and messages. */
function WsSidebar({
  groups,
  selected,
  query,
  onQuery,
  pathBase,
}: WsSidebarProps) {
  const t = useText(WS_TEXT);
  const words = useText(WS_MODEL_TEXT);
  const shown = filterGroups(groups, query);
  const navRef = useRef<HTMLElement>(null);
  const links = () =>
    Array.from(
      navRef.current?.querySelectorAll<HTMLAnchorElement>("a.ws-nav-link") ??
        [],
    );
  // Arrow keys move between the links (Home/End to the ends), and ArrowDown
  // from the search goes to the first; each link stays a Tab stop too.
  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = arrowTarget(event.key, links(), document.activeElement);
    if (target) {
      event.preventDefault();
      target.focus();
    }
  };
  return (
    <nav
      ref={navRef}
      className="ws-sidebar"
      aria-label={t("label")}
    >
      <Field label={t("search")}>
        <TextInput
          type="search"
          value={query}
          onChange={onQuery}
          onKeyDown={(event) => {
            const first = links()[0];
            if (event.key === "ArrowDown" && first) {
              event.preventDefault();
              first.focus();
            }
          }}
          placeholder={t("searchPlaceholder")}
          {...SEARCH_SHORTCUT}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      {shown.length === 0 && (
        <p
          className="muted"
          data-testid="ws-search-empty"
        >
          {t("noMatch", { query })}
        </p>
      )}
      <div
        className="ws-sidebar-list"
        onKeyDown={onListKey}
      >
        {shown.map((group) => (
          <section
            key={group.title}
            className="ws-group"
            data-testid={`ws-group-${group.title}`}
          >
            <h2 className="ws-group-title">
              {Object.hasOwn(GROUP_TITLES, group.title)
                ? words(GROUP_TITLES[group.title]!)
                : group.title}
            </h2>
            <ul>
              {group.items.map((item) => (
                <li key={item.slug}>
                  <Link
                    to={itemPath(item.slug, query, pathBase)}
                    className="ws-nav-link"
                    activeMatch="exact"
                    data-selected={item.slug === selected ? "true" : undefined}
                    data-testid={`ws-nav-${item.slug}`}
                  >
                    <span className="ws-nav-label">
                      {Object.hasOwn(PANEL_LABELS, item.slug)
                        ? words(PANEL_LABELS[item.slug]!)
                        : item.label}
                    </span>
                    {item.hint && (
                      <span className="ws-nav-hint">{item.hint}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}

/** Props of {@link WsReference}. */
export interface WsReferenceProps {
  /** The AsyncAPI document. */
  document: SpecDocument;
  /** The extension prefixes to read; defaults to the configured ones. */
  extensions?: readonly string[];
  /** The subprotocol shown when the document states none. */
  defaultSubprotocol?: string;
  /** Labels and meanings for the limits, when the embedding viewer knows them. */
  limitsInfo?: Readonly<Record<string, LimitInfo>>;
  /** The console the try-it cards open (the jobs UI's Events console), when the host has one. */
  console?: WsConsole;
  /** Answers "does the caller hold this permission" (the have/lack markers). */
  probe?: PermissionProbe;
  /** The host's contract for the try-it's address fields. */
  address?: WsAddressOptions;
  /** The docs section's path within the host app ("" for a standalone viewer). */
  pathBase?: string;
}

/** The reference for a loaded document. */
export function WsReference({
  document: spec,
  extensions,
  defaultSubprotocol,
  limitsInfo,
  console: consoleOptions,
  probe,
  address,
  pathBase = "",
}: WsReferenceProps) {
  const t = useText(WS_TEXT);
  const paneOptions: WsPaneOptions = {
    console: consoleOptions,
    probe,
    address,
    pathBase,
  };
  const doc = useMemo(
    () => readWsDoc(spec, { extensions, defaultSubprotocol }),
    [spec, extensions, defaultSubprotocol],
  );
  const groups = useMemo(() => navGroups(doc), [doc]);
  const { item } = useParams<{ item?: string }>();
  const [query, setQuery] = useQueryParam("q");

  const connection = doc.channels.find((channel) => channel.isConnection);
  const slug = item ?? connection?.slug ?? doc.channels[0]?.slug ?? "";
  const selection = selectItem(doc, slug);

  let pane;
  if (selection === null) {
    pane = (
      <EmptyState
        title={t("noItemTitle")}
        description={
          <>
            {t.rich("noItemBody", {
              slug,
              code,
              link: linkTo(`${pathBase}/ws`),
            })}
          </>
        }
      />
    );
  } else {
    switch (selection.kind) {
      case "channel":
        pane = (
          <ChannelPane
            doc={doc}
            root={spec}
            channel={selection.channel}
            limitsInfo={limitsInfo}
            {...paneOptions}
          />
        );
        break;
      case "operation":
        pane = (
          <OperationPane
            doc={doc}
            operation={selection.operation}
            {...paneOptions}
          />
        );
        break;
      case "message":
        pane = (
          <MessagePane
            doc={doc}
            root={spec}
            message={selection.message}
            {...paneOptions}
          />
        );
        break;
      case "limits":
        pane = doc.limits && (
          <LimitsPanel
            limits={doc.limits}
            extensionKey={doc.extensionKeys.limits}
            limitsInfo={limitsInfo}
          />
        );
        break;
      case "close-codes":
        pane = <CloseCodesPanel doc={doc} />;
        break;
      case "upgrade-refusals":
        pane = <RefusalsPanel doc={doc} />;
        break;
    }
  }

  return (
    <div
      className="screen ws-docs"
      data-testid="ws-docs"
    >
      <DocHeader doc={doc} />
      <div className="ws-overview">
        <ServerPanel doc={doc} />
        <SecurityPanel doc={doc} />
      </div>
      <div className="ws-layout">
        <WsSidebar
          groups={groups}
          selected={selection ? slug : ""}
          query={query}
          onQuery={setQuery}
          pathBase={pathBase}
        />
        <section
          className="ws-main"
          aria-label={t("selected")}
          data-testid="ws-main"
          data-selected={selection ? slug : ""}
        >
          {pane}
        </section>
      </div>
    </div>
  );
}
