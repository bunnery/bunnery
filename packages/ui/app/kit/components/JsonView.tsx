import type { ReactNode } from "react";
import { useState } from "react";
import { cx } from "./classNames";
import { isList, safeStringify } from "./copy";
import { CopyButton } from "./CopyButton";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** A JSON string's quote, drawn around a string value. */
const QUOTE = '"';

/** The view's own words; the JSON itself is shown as it is. */
const JSON_VIEW_TEXT = defineMessages("kit.jsonView", {
  /** The copy button's name, after what the JSON is. */
  copyLabel: "Copy {label}",
  /** In place of a value that contains itself. */
  circular: "[Circular]",
  /** The button under a long list or object, showing the next part. */
  showMoreItems: "Show {count} more ({hidden} hidden)",
  /** The button that shows the whole of a long string. */
  showMoreChars: "Show more ({count} chars)",
  /** The button that cuts a long string short again. */
  showLess: "Show less",
});

/** Limits of a {@link JsonView}. */
interface ViewLimits {
  /** Levels expanded on first render. */
  expandDepth: number;
  /** Characters of a string shown before "show more". */
  maxStringLength: number;
  /** Children rendered per expand (and per "show more"). */
  maxChildren: number;
}

/** Props of {@link JsonView}, for a value of type `TValue`. */
export interface JsonViewProps<TValue> {
  /** Any value: JSON, `undefined`, a `Date`, a `bigint`, even a circular object. */
  value: TValue;
  /** Accessible name of the tree, e.g. "Job data". Defaults to `"JSON"`. */
  label?: string;
  /** Levels expanded on first render; `0` starts collapsed. Defaults to `1`. */
  expandDepth?: number;
  /** Characters of a string shown before a "show more" control. Defaults to `200`. */
  maxStringLength?: number;
  /** Array items / object keys rendered per expand; "show more" renders the next batch. Defaults to `100`. */
  maxChildren?: number;
  /** Show a Copy button for the whole value (serialised on click, circular-safe). Defaults to `true`. */
  copyable?: boolean;
  /** Extra class names. */
  className?: string;
}

/** What a value looks like to the viewer. */
type Kind =
  | "object"
  | "array"
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "undefined"
  | "other";

/** Classifies a value for rendering. */
function kindOf<T>(value: T): Kind {
  if (value === null) {
    return "null";
  }
  if (isList(value)) {
    return "array";
  }
  switch (typeof value) {
    case "object":
      return value instanceof Date ? "other" : "object";
    case "string":
      return "string";
    case "number":
    case "bigint":
      return "number";
    case "boolean":
      return "boolean";
    case "undefined":
      return "undefined";
    default:
      return "other";
  }
}

/** A primitive's (or opaque value's) text. */
function scalarText<T>(value: T): string {
  if (typeof value === "bigint") {
    return `${value}n`;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  if (typeof value === "symbol" || typeof value === "function") {
    return value.toString();
  }
  return String(value);
}

/** One child of a container of type `T`: its key or index, and its value. */
type Entry<T> = [string, T[Extract<keyof T, string>]];

/** The first `limit` own entries of an object; never touches the rest. */
function entriesOf<T extends object>(value: T, limit: number): Entry<T>[] {
  const entries: Entry<T>[] = [];
  if (limit <= 0) return entries;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    entries.push([key, value[key]]);
    if (entries.length >= limit) break;
  }
  return entries;
}

/** The first `limit` items of a list, keyed by index; never touches the rest. */
function itemsOf<T extends readonly unknown[]>(
  value: T,
  limit: number,
): [string, T[number]][] {
  // `map` skips a sparse list's holes, as the rendering below does.
  return value
    .slice(0, limit)
    .map((item: T[number], index): [string, T[number]] => [
      String(index),
      item,
    ]);
}

/**
 * A read-only, collapsible tree of any value. Built for job payloads of any
 * size: levels past `expandDepth` start collapsed, each expand renders at
 * most `maxChildren` children (with "show more"), long strings are cut at
 * `maxStringLength`, and a reference back to an ancestor renders as
 * `[Circular]` instead of recursing.
 */
export function JsonView<TValue>({
  value,
  label = "JSON",
  expandDepth = 1,
  maxStringLength = 200,
  maxChildren = 100,
  copyable = true,
  className,
}: JsonViewProps<TValue>) {
  const t = useText(JSON_VIEW_TEXT);
  const limits: ViewLimits = { expandDepth, maxStringLength, maxChildren };
  return (
    <div className={cx("json-view", className)}>
      {copyable && (
        <div className="json-view-toolbar">
          <CopyButton
            text={() => safeStringify(value, 2)}
            ariaLabel={t("copyLabel", { label })}
          />
        </div>
      )}
      <ul
        className="json-tree"
        aria-label={label}
      >
        <JsonNode
          name={null}
          value={value}
          depth={0}
          ancestors={[]}
          limits={limits}
        />
      </ul>
    </div>
  );
}

/** Props of {@link JsonNode}. */
interface JsonNodeProps<TValue> {
  /** The key or index, or `null` at the root. */
  name: string | null;
  /** The value at this node. */
  value: TValue;
  /** Nesting level, root = 0. */
  depth: number;
  /** The containers above this node, for the circular check. */
  ancestors: readonly object[];
  /** Rendering limits. */
  limits: ViewLimits;
}

/** One key/value row, expandable when the value is a non-empty container. */
function JsonNode<TValue>({
  name,
  value,
  depth,
  ancestors,
  limits,
}: JsonNodeProps<TValue>) {
  const t = useText(JSON_VIEW_TEXT);
  const kind = kindOf(value);
  const key = name === null ? null : <span className="json-key">{name}: </span>;

  if (
    (kind !== "object" && kind !== "array") ||
    typeof value !== "object" ||
    value === null
  ) {
    return (
      <li className="json-row">
        {key}
        {typeof value === "string" ? (
          <JsonString
            text={value}
            maxLength={limits.maxStringLength}
          />
        ) : (
          <span className={`json-${kind}`}>{scalarText(value)}</span>
        )}
      </li>
    );
  }

  const container = value;
  if (ancestors.includes(container)) {
    return (
      <li className="json-row">
        {key}
        <span className="json-circular">{t("circular")}</span>
      </li>
    );
  }
  return (
    <JsonContainer
      nameNode={key}
      value={container}
      depth={depth}
      ancestors={ancestors}
      limits={limits}
    />
  );
}

/** Props of {@link JsonContainer}. */
interface JsonContainerProps<TValue extends object> {
  /** The rendered key, or `null` at the root. */
  nameNode: ReactNode;
  /** The object or array. */
  value: TValue;
  /** Nesting level. */
  depth: number;
  /** The containers above it. */
  ancestors: readonly object[];
  /** Rendering limits. */
  limits: ViewLimits;
}

/** An object or array: a disclosure button, and its children once expanded. */
function JsonContainer<TValue extends object>({
  nameNode,
  value,
  depth,
  ancestors,
  limits,
}: JsonContainerProps<TValue>) {
  const t = useText(JSON_VIEW_TEXT);
  const [expanded, setExpanded] = useState(depth < limits.expandDepth);
  const [shown, setShown] = useState(limits.maxChildren);
  // Object.keys is O(n) but cheap next to rendering; children are only
  // materialised while expanded.
  const isArray = isList(value);
  const size = isList(value) ? value.length : Object.keys(value).length;
  const open = isArray ? "[" : "{";
  const close = isArray ? "]" : "}";
  const summary = isArray
    ? `${size} ${size === 1 ? "item" : "items"}`
    : `${size} ${size === 1 ? "key" : "keys"}`;

  if (size === 0) {
    return (
      <li className="json-row">
        {nameNode}
        <span className="json-punct">
          {open}
          {close}
        </span>
      </li>
    );
  }

  const children = !expanded
    ? []
    : isList(value)
      ? itemsOf(value, shown)
      : entriesOf(value, shown);
  const nextAncestors = expanded ? [...ancestors, value] : ancestors;
  return (
    <li className="json-row json-container">
      <button
        type="button"
        className="json-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((current) => !current)}
      >
        <span
          className="json-caret"
          aria-hidden="true"
        />
        {nameNode}
        <span className="json-punct">{open}</span>
        {!expanded && (
          <>
            <span className="json-summary">{summary}</span>
            <span className="json-punct">{close}</span>
          </>
        )}
      </button>
      {expanded && (
        <>
          <ul className="json-children">
            {children.map(([key, item]) => (
              <JsonNode
                key={key}
                name={key}
                value={item}
                depth={depth + 1}
                ancestors={nextAncestors}
                limits={limits}
              />
            ))}
            {size > shown && (
              <li className="json-row">
                <button
                  type="button"
                  className="json-more"
                  onClick={() =>
                    setShown((current) => current + limits.maxChildren)
                  }
                >
                  {t("showMoreItems", {
                    count: Math.min(limits.maxChildren, size - shown),
                    hidden: size - shown,
                  })}
                </button>
              </li>
            )}
          </ul>
          <span className="json-punct">{close}</span>
        </>
      )}
    </li>
  );
}

/** Props of {@link JsonString}. */
interface JsonStringProps {
  /** The string. */
  text: string;
  /** String length before truncation. */
  maxLength: number;
}

/** A string value; a long one truncates with "show more". */
function JsonString({ text, maxLength }: JsonStringProps) {
  const t = useText(JSON_VIEW_TEXT);
  const [full, setFull] = useState(false);
  const cut = !full && text.length > maxLength;
  return (
    <>
      <span className="json-string">
        {QUOTE}
        {cut ? text.slice(0, maxLength) : text}
        {cut ? "…" : ""}
        {QUOTE}
      </span>
      {text.length > maxLength && (
        <button
          type="button"
          className="json-more"
          aria-expanded={full}
          onClick={() => setFull((current) => !current)}
        >
          {full ? t("showLess") : t("showMoreChars", { count: text.length })}
        </button>
      )}
    </>
  );
}
