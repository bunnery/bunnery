import type { JsonValue } from "@bunnery/contract";
import type {
  SchemaChild,
  SchemaFact,
  SchemaObject,
  SchemaRoot,
} from "./resolve";
import { useState } from "react";
import { cx } from "../../../../kit/components/classNames";
import type { Text } from "../../../../kit/i18n/context";
import { useText } from "../../../../kit/i18n/context";
import { defineMessages } from "../../../../kit/i18n/define";
import { Prose } from "./Prose";
import {
  additionalFields,
  deref,
  isSchemaObject,
  MAX_SCHEMA_LEVEL,
  refName,
  refOf,
  schemaChildren,
  schemaFacts,
  typeLabel,
} from "./resolve";

/** A schema tree's words: its markers, notes, constraints and alternatives. */
const SCHEMA_TEXT = defineMessages("docs.schema", {
  /** The tree's accessible name, unless the screen gives one. */
  label: "Schema",
  /** The tooltip on a `$ref` that opens in the side panel; the reference is kept as it is. */
  openRef: "Open {ref}",
  /** The toggle that expands a node, named after it. */
  expand: "Expand {name}",
  /** The toggle that collapses a node, named after it. */
  collapse: "Collapse {name}",
  /** The name of the root node in its toggle. */
  root: "schema",
  /** The tooltip on a field that must be given. */
  requiredHint: "Required",
  /** Beside a field that must be given. */
  required: "required",
  /** The tooltip on a schema that contains itself. */
  recursiveHint: "This schema contains itself; it is expanded above.",
  /** Beside a schema that contains itself. */
  recursive: "recursive",
  /** Beside a reference that resolves to nothing; `$ref` is kept as it is. */
  unresolved: "unresolved $ref",
  /** Under an object that takes no field it does not list. */
  closed: "No other fields: any field not listed is refused.",
  /** Under an object that takes any other field. */
  open: "Other fields: any value.",
  /** The heading above the alternatives of which exactly one must match. */
  oneOf: "Exactly one of",
  /** The heading above the alternatives of which at least one must match. */
  anyOf: "Any of",
  /** The heading above the parts that must all match. */
  allOf: "All of",
  /** One alternative, numbered. */
  option: "Option {number}",
  /** One part, numbered. */
  part: "Part {number}",
  /** The node for fields an object does not list. */
  additional: "any other field",
  /** A yes-or-no constraint that holds (nullable, deprecated, read only, write only). */
  yes: "yes",
  /** The constraint `format`. */
  factFormat: "format",
  /** The constraint `const`: the one value allowed. */
  factConst: "const",
  /** The constraint `enum`: the values allowed. */
  factEnum: "one of",
  /** The value used when none is given. */
  factDefault: "default",
  /** The lowest value allowed. */
  factMinimum: "min",
  /** The value every allowed one is above. */
  factExclusiveMinimum: "above",
  /** The highest value allowed. */
  factMaximum: "max",
  /** The value every allowed one is below. */
  factExclusiveMaximum: "below",
  /** The number every allowed value is a multiple of. */
  factMultipleOf: "multiple of",
  /** The shortest text allowed. */
  factMinLength: "min length",
  /** The longest text allowed. */
  factMaxLength: "max length",
  /** The pattern text must match. */
  factPattern: "pattern",
  /** The fewest items allowed. */
  factMinItems: "min items",
  /** The most items allowed. */
  factMaxItems: "max items",
  /** A list whose items must all differ. */
  factUniqueItems: "unique items",
  /** The fewest fields allowed. */
  factMinProperties: "min fields",
  /** The most fields allowed. */
  factMaxProperties: "max fields",
  /** The media type of a text's content. */
  factContentMediaType: "media type",
  /** The encoding of a text's content. */
  factContentEncoding: "encoding",
  /** Example values. */
  factExamples: "examples",
  /** An example value. */
  factExample: "example",
  /** A value that may be null. */
  factNullable: "nullable",
  /** A field that is deprecated. */
  factDeprecated: "deprecated",
  /** A field the API writes and never reads. */
  factReadOnly: "read only",
  /** A field the API reads and never returns. */
  factWriteOnly: "write only",
});

/** The schema tree's text function. */
type SchemaText = Text<typeof SCHEMA_TEXT.messages>;

/** A constraint's message, by its keyword. */
const FACT_MESSAGES: Readonly<
  Record<string, keyof typeof SCHEMA_TEXT.messages>
> = {
  format: "factFormat",
  const: "factConst",
  enum: "factEnum",
  default: "factDefault",
  minimum: "factMinimum",
  exclusiveMinimum: "factExclusiveMinimum",
  maximum: "factMaximum",
  exclusiveMaximum: "factExclusiveMaximum",
  multipleOf: "factMultipleOf",
  minLength: "factMinLength",
  maxLength: "factMaxLength",
  pattern: "factPattern",
  minItems: "factMinItems",
  maxItems: "factMaxItems",
  uniqueItems: "factUniqueItems",
  minProperties: "factMinProperties",
  maxProperties: "factMaxProperties",
  contentMediaType: "factContentMediaType",
  contentEncoding: "factContentEncoding",
  examples: "factExamples",
  example: "factExample",
  nullable: "factNullable",
  deprecated: "factDeprecated",
  readOnly: "factReadOnly",
  writeOnly: "factWriteOnly",
};

/** The constraints whose value is only "yes". */
const YES_FACTS: ReadonlySet<string> = new Set([
  "nullable",
  "deprecated",
  "readOnly",
  "writeOnly",
]);

/** A constraint's label: the message for its keyword, else the model's. */
function factLabel(fact: SchemaFact, t: SchemaText): string {
  const key = Object.hasOwn(FACT_MESSAGES, fact.key)
    ? FACT_MESSAGES[fact.key]
    : undefined;
  return key === undefined ? fact.label : t(key);
}

/** A child's name: numbered alternatives and the other-fields node in words, the rest as the model names them. */
function childName(child: SchemaChild, t: SchemaText): string {
  const index = Number(child.key.slice(child.key.indexOf(":") + 1));
  switch (child.kind) {
    case "oneOf":
    case "anyOf":
      return t("option", { number: index + 1 });
    case "allOf":
      return t("part", { number: index + 1 });
    case "additional":
      return t("additional");
    default:
      return child.label;
  }
}

/** Props of {@link SchemaTree}. */
export interface SchemaTreeProps {
  /** The schema to render: an object, `true`/`false`, or a `{ $ref }`. */
  schema: JsonValue | undefined;
  /** The document the schema came from; every `$ref` resolves against it (`#/components/schemas/X`). */
  root: SchemaRoot;
  /** Levels expanded on first render; `0` starts collapsed. Defaults to `1`. */
  depth?: number;
  /**
   * Called when a `$ref`'s name is activated, e.g. to open that component in
   * a side panel. When omitted the name is plain text; the reference can
   * still be expanded in place.
   */
  onRef?: (ref: string, name: string) => void;
  /** Accessible name of the tree, e.g. "Request body schema". Defaults to the `docs.schema.label` message, "Schema" in English. */
  label?: string;
  /** Extra class names on the wrapper. */
  className?: string;
}

/**
 * A JSON Schema (2020-12, as OpenAPI 3.1 and AsyncAPI 3.0 write it) as an
 * expandable tree: each node shows its name, a required marker, its type,
 * its `$ref` name, its constraints and its description; objects expand into
 * properties (noting `additionalProperties: false` as "No other fields"),
 * arrays into their items, and `oneOf`/`anyOf`/`allOf` into labelled
 * alternatives. A `$ref` already open above a node is shown as recursive
 * and not expanded again, so a cyclic schema renders finitely.
 */
export function SchemaTree({
  schema,
  root,
  depth = 1,
  onRef,
  label,
  className,
}: SchemaTreeProps) {
  const t = useText(SCHEMA_TEXT);
  return (
    <div
      className={cx("schema-tree", className)}
      role="group"
      aria-label={label ?? t("label")}
    >
      <ul className="schema-list">
        <SchemaNode
          child={null}
          schema={schema}
          root={root}
          level={0}
          depth={depth}
          refChain={[]}
          onRef={onRef}
        />
      </ul>
    </div>
  );
}

/** Props of {@link SchemaNode}. */
interface SchemaNodeProps {
  /** How the parent reached this node, or `null` at the root. */
  child: SchemaChild | null;
  /** The node's schema, possibly a `$ref`. */
  schema: JsonValue | undefined;
  /** The document. */
  root: SchemaRoot;
  /** Nesting level, root = 0. */
  level: number;
  /** Levels expanded on first render. */
  depth: number;
  /** The `$ref`s open above this node, for the cycle check. */
  refChain: readonly string[];
  /** See {@link SchemaTreeProps.onRef}. */
  onRef: SchemaTreeProps["onRef"];
}

/** A `$ref`'s name: a button when the tree can open it, text otherwise. */
function RefName({
  refValue,
  onRef,
}: {
  /** The `$ref` string. */
  refValue: string;
  /** Opens it, when given. */
  onRef: SchemaTreeProps["onRef"];
}) {
  const t = useText(SCHEMA_TEXT);
  const name = refName(refValue);
  if (!onRef) {
    return (
      <code
        className="schema-ref"
        title={refValue}
      >
        {name}
      </code>
    );
  }
  return (
    <button
      type="button"
      className="schema-ref schema-ref-link"
      title={t("openRef", { ref: refValue })}
      onClick={() => onRef(refValue, name)}
    >
      {name}
    </button>
  );
}

/** A reference's facts: its target's, overridden by its own siblings' (a `default` beside a `$ref`). */
function mergeFacts(
  own: SchemaObject,
  target: JsonValue | undefined,
): SchemaFact[] {
  const { $ref: _ref, ...rest } = own;
  const siblings = schemaFacts(rest);
  const keys = new Set(siblings.map((fact) => fact.key));
  return [
    ...schemaFacts(target).filter((fact) => !keys.has(fact.key)),
    ...siblings,
  ];
}

/** One node: its row, description and notes, and its children once expanded. */
function SchemaNode({
  child,
  schema,
  root,
  level,
  depth,
  refChain,
  onRef,
}: SchemaNodeProps) {
  const t = useText(SCHEMA_TEXT);
  const ref = refOf(schema);
  const resolved = deref(schema, root);
  const target = resolved.schema;
  const recursive =
    resolved.cycle || resolved.refs.some((item) => refChain.includes(item));
  const unresolved = ref !== undefined && target === undefined && !recursive;
  const children =
    recursive || level >= MAX_SCHEMA_LEVEL ? [] : schemaChildren(target);
  const [expanded, setExpanded] = useState(level < depth);

  // A `$ref`'s siblings annotate it; they win over the target's.
  const own = isSchemaObject(schema) ? schema : {};
  const description =
    typeof own.description === "string"
      ? own.description
      : isSchemaObject(target) && typeof target.description === "string"
        ? target.description
        : undefined;
  const facts =
    ref === undefined ? schemaFacts(schema) : mergeFacts(own, target);
  // A reference shows its target's type beside its name, once it resolves.
  const type =
    ref === undefined
      ? typeLabel(schema, root)
      : recursive || unresolved
        ? null
        : typeLabel(target, root);
  const extra = additionalFields(target);
  const name = child === null ? null : childName(child, t);
  const nextChain = [...refChain, ...resolved.refs];

  return (
    <li
      className="schema-node"
      data-kind={child?.kind ?? "root"}
    >
      <div className="schema-row">
        {children.length > 0 ? (
          <button
            type="button"
            className="schema-toggle"
            data-mirror
            aria-expanded={expanded}
            aria-label={t(expanded ? "collapse" : "expand", {
              name: name ?? t("root"),
            })}
            onClick={() => setExpanded((open) => !open)}
          >
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
          </button>
        ) : (
          <span
            className="schema-toggle-spacer"
            aria-hidden="true"
          />
        )}
        {name !== null && <span className="schema-name">{name}</span>}
        {child?.required && (
          <span
            className="schema-required"
            title={t("requiredHint")}
          >
            {t("required")}
          </span>
        )}
        {type !== null && <span className="schema-type">{type}</span>}
        {ref !== undefined && (
          <RefName
            refValue={ref}
            onRef={onRef}
          />
        )}
        {recursive && (
          <span
            className="schema-note-inline"
            title={t("recursiveHint")}
          >
            {t("recursive")}
          </span>
        )}
        {unresolved && (
          <span className="schema-note-inline schema-unresolved">
            {t("unresolved")}
          </span>
        )}
        {facts.map((fact) => (
          <span
            key={fact.key}
            className="schema-fact"
            data-fact={fact.key}
          >
            <span className="schema-fact-label">{factLabel(fact, t)}</span>{" "}
            <code>{YES_FACTS.has(fact.key) ? t("yes") : fact.value}</code>
          </span>
        ))}
      </div>
      {description !== undefined && (
        <div className="schema-description">
          <Prose text={description} />
        </div>
      )}
      {extra === "closed" && (
        <p
          className="schema-closed"
          data-testid="schema-closed"
        >
          {t("closed")}
        </p>
      )}
      {extra === "any" && <p className="schema-open">{t("open")}</p>}
      {expanded && children.length > 0 && (
        <ul className="schema-list">
          {children.map((item, index) => {
            const previous = children[index - 1];
            const composition =
              (item.kind === "oneOf" ||
                item.kind === "anyOf" ||
                item.kind === "allOf") &&
              previous?.kind !== item.kind
                ? item.kind
                : undefined;
            return (
              <SchemaChildItem
                key={item.key}
                item={item}
                heading={composition === undefined ? undefined : t(composition)}
                root={root}
                level={level + 1}
                depth={depth}
                refChain={nextChain}
                onRef={onRef}
              />
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** A child node, preceded by its composition's heading when it opens one. */
function SchemaChildItem({
  item,
  heading,
  ...rest
}: Omit<SchemaNodeProps, "child" | "schema"> & {
  /** The child. */
  item: SchemaChild;
  /** "Any of" etc., before the first alternative of a composition. */
  heading: string | undefined;
}) {
  return (
    <>
      {heading !== undefined && (
        <li className="schema-composition">{heading}</li>
      )}
      <SchemaNode
        {...rest}
        child={item}
        schema={item.schema}
      />
    </>
  );
}
