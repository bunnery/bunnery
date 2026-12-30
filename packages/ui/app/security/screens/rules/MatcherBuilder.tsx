/**
 * The matcher builder (ui.md §4.3, layers.md L7): a request rule's
 * condition edited as a tree — **all** or **any** of a list, **not** one,
 * and tests of one target each (its comparison chosen by the target's
 * kind) — with a `regex`'s verdict shown live as it is typed, from the
 * control plane's own check. A condition it cannot show is edited as JSON.
 * U4's policy editor embeds it for its request-rules tab.
 */
import type { ReactNode } from "react";
import type { ConditionNode, MatchNode, MatchOp } from "./conditionModel";
import { Button } from "../../../kit/components/Button";
import { useText } from "../../../kit/i18n";
import {
  ASN_OPS,
  newMatch,
  NUMBER_OPS,
  regexVerdict,
  STRING_OPS,
  TARGETS,
  targetOf,
} from "./conditionModel";
import { oneOf } from "../../json";
import { CONDITIONS_TEXT, MATCHER_TEXT } from "./matcherText";

/** Props of {@link MatcherBuilder}. */
export interface MatcherBuilderProps {
  /** The condition. */
  value: ConditionNode;
  /** Called with the changed condition. */
  onChange: (value: ConditionNode) => void;
  /** Read-only. */
  disabled?: boolean;
}

/** A comparison's message, for people. */
const OP_KEYS: Readonly<
  Record<string, keyof typeof MATCHER_TEXT.messages | undefined>
> = {
  equals: "opEquals",
  in: "opIn",
  prefix: "opPrefix",
  suffix: "opSuffix",
  contains: "opContains",
  glob: "opGlob",
  regex: "opRegex",
  exists: "opExists",
  length: "opLength",
  gt: "opGt",
  gte: "opGte",
  lt: "opLt",
  lte: "opLte",
  cidr: "opCidr",
};

/** The comparisons a target takes. */
function opsOf(target: string): readonly MatchOp[] {
  const kind = targetOf(target).kind;
  if (kind === "number") return NUMBER_OPS;
  if (kind === "asn") return ASN_OPS;
  if (kind === "cidr") return ["cidr"];
  if (kind === "cookie") return ["exists"];
  return STRING_OPS;
}

/** See the module's description. */
export function MatcherBuilder({
  value,
  onChange,
  disabled = false,
}: MatcherBuilderProps) {
  return (
    <div
      className="matcher-builder"
      data-testid="matcher-builder"
    >
      <NodeEditor
        node={value}
        path="0"
        onChange={onChange}
        onRemove={undefined}
        disabled={disabled}
      />
    </div>
  );
}

/** Props of {@link NodeEditor}. */
interface NodeEditorProps {
  /** The node. */
  node: ConditionNode;
  /** Its place in the tree (`0.1.2`), for test ids. */
  path: string;
  /** Called with the changed node. */
  onChange: (node: ConditionNode) => void;
  /** Removes it from its group; absent at the root. */
  onRemove: (() => void) | undefined;
  /** Read-only. */
  disabled: boolean;
}

/** One node of the tree. */
function NodeEditor({
  node,
  path,
  onChange,
  onRemove,
  disabled,
}: NodeEditorProps) {
  const t = useText(MATCHER_TEXT);
  const remove =
    onRemove === undefined || disabled ? null : (
      <Button
        size="sm"
        variant="ghost"
        data-testid={`node-remove-${path}`}
        onClick={onRemove}
      >
        {t("remove")}
      </Button>
    );
  if (node.kind === "raw") {
    return (
      <fieldset className="matcher-node">
        <legend>{t("rawLegend")}</legend>
        <textarea
          placeholder={t("rawPlaceholder")}
          className="input"
          rows={6}
          value={node.json}
          disabled={disabled}
          data-testid={`node-raw-${path}`}
          onChange={(e) => onChange({ kind: "raw", json: e.target.value })}
        />
        {remove}
      </fieldset>
    );
  }
  if (node.kind === "not") {
    return (
      <fieldset className="matcher-node">
        <legend>{t("notLegend")}</legend>
        <NodeEditor
          node={node.child}
          path={`${path}.0`}
          onChange={(child) => onChange({ kind: "not", child })}
          onRemove={undefined}
          disabled={disabled}
        />
        {disabled ? null : (
          <Button
            size="sm"
            variant="ghost"
            data-testid={`node-unnegate-${path}`}
            onClick={() => onChange(node.child)}
          >
            {t("unnegate")}
          </Button>
        )}
        {remove}
      </fieldset>
    );
  }
  if (node.kind === "all" || node.kind === "any") {
    const setChild = (index: number, child: ConditionNode) =>
      onChange({
        kind: node.kind,
        children: node.children.map((item, at) =>
          at === index ? child : item,
        ),
      });
    return (
      <fieldset className="matcher-node">
        <legend>
          <select
            data-always-set
            className="input"
            value={node.kind}
            disabled={disabled}
            aria-label={t("group")}
            data-testid={`node-group-${path}`}
            onChange={(e) =>
              onChange({
                kind: e.target.value === "any" ? "any" : "all",
                children: node.children,
              })
            }
          >
            <option value="all">{t("allOf")}</option>
            <option value="any">{t("anyOf")}</option>
          </select>
        </legend>
        {node.children.map((child, index) => (
          <NodeEditor
            key={`${path}.${index}`}
            node={child}
            path={`${path}.${index}`}
            onChange={(next) => setChild(index, next)}
            onRemove={() =>
              onChange({
                kind: node.kind,
                children: node.children.filter((_, at) => at !== index),
              })
            }
            disabled={disabled}
          />
        ))}
        {disabled ? null : (
          <div className="matcher-actions">
            <Button
              size="sm"
              data-testid={`node-add-test-${path}`}
              onClick={() =>
                onChange({
                  kind: node.kind,
                  children: [...node.children, newMatch()],
                })
              }
            >
              {t("addTest")}
            </Button>
            <Button
              size="sm"
              data-testid={`node-add-group-${path}`}
              onClick={() =>
                onChange({
                  kind: node.kind,
                  children: [
                    ...node.children,
                    {
                      kind: node.kind === "all" ? "any" : "all",
                      children: [newMatch()],
                    },
                  ],
                })
              }
            >
              {t("addGroup")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid={`node-negate-${path}`}
              onClick={() => onChange({ kind: "not", child: node })}
            >
              {t("negate")}
            </Button>
          </div>
        )}
        {remove}
      </fieldset>
    );
  }
  if (node.kind !== "match") return null;
  return (
    <MatchEditor
      node={node}
      path={path}
      onChange={onChange}
      remove={remove}
      disabled={disabled}
    />
  );
}

/** One test. */
function MatchEditor({
  node,
  path,
  onChange,
  remove,
  disabled,
}: {
  node: MatchNode;
  path: string;
  onChange: (node: ConditionNode) => void;
  remove: ReactNode;
  disabled: boolean;
}) {
  const t = useText(MATCHER_TEXT);
  const c = useText(CONDITIONS_TEXT);
  const target = targetOf(node.target);
  const ops = opsOf(node.target);
  const set = (change: Partial<MatchNode>) => onChange({ ...node, ...change });
  const list = node.op === "in" || node.op === "cidr";
  const verdict = regexVerdict(node);
  const boolean = node.op === "exists";
  return (
    <fieldset
      className="matcher-node matcher-test"
      data-testid={`node-match-${path}`}
    >
      <select
        data-always-set
        className="input"
        value={node.target}
        disabled={disabled}
        aria-label={t("target")}
        data-testid={`match-target-${path}`}
        onChange={(e) => {
          const next = e.target.value;
          const nextOps = opsOf(next);
          set({
            target: next,
            op: nextOps.includes(node.op) ? node.op : nextOps[0],
          });
        }}
      >
        {TARGETS.map((item) => (
          <option
            key={item.id}
            value={item.id}
          >
            {item.routeStage === true
              ? t("targetOnceRouted", { target: c(item.label) })
              : c(item.label)}
          </option>
        ))}
      </select>
      {target.kind === "named" || target.kind === "cookie" ? (
        <input
          className="input"
          value={node.name}
          disabled={disabled}
          placeholder={
            target.kind === "cookie"
              ? t("cookieNamePlaceholder")
              : t("namePlaceholder")
          }
          aria-label={t("nameLabel", { target: c(target.label) })}
          data-testid={`match-name-${path}`}
          onChange={(e) => set({ name: e.target.value })}
        />
      ) : null}
      <select
        data-always-set
        className="input"
        value={node.op}
        disabled={disabled || ops.length === 1}
        aria-label={t("comparison")}
        data-testid={`match-op-${path}`}
        onChange={(e) => {
          const op = oneOf(ops, e.target.value);
          if (op !== undefined) set({ op });
        }}
      >
        {ops.map((op) => (
          <option
            key={op}
            value={op}
          >
            {OP_KEYS[op] === undefined ? op : t(OP_KEYS[op])}
          </option>
        ))}
      </select>
      {node.op === "length" ? (
        <select
          data-always-set
          className="input"
          value={node.lengthOp}
          disabled={disabled}
          aria-label={t("lengthComparison")}
          data-testid={`match-length-op-${path}`}
          onChange={(e) => {
            const lengthOp = oneOf(NUMBER_OPS, e.target.value);
            if (lengthOp !== undefined) set({ lengthOp });
          }}
        >
          {NUMBER_OPS.map((op) => (
            <option
              key={op}
              value={op}
            >
              {t(OP_KEYS[op]!)}
            </option>
          ))}
        </select>
      ) : null}
      {boolean ? (
        <select
          data-always-set
          className="input"
          value={node.value === "false" ? "false" : "true"}
          disabled={disabled}
          aria-label={t("present")}
          data-testid={`match-value-${path}`}
          onChange={(e) => set({ value: e.target.value })}
        >
          <option value="true">{t("yes")}</option>
          <option value="false">{t("no")}</option>
        </select>
      ) : list ? (
        <textarea
          placeholder={t("listPlaceholder")}
          className="input"
          rows={3}
          value={node.value}
          disabled={disabled}
          aria-label={t("values")}
          data-testid={`match-value-${path}`}
          onChange={(e) => set({ value: e.target.value })}
        />
      ) : (
        <input
          placeholder={t("valuePlaceholder")}
          className="input"
          value={node.value}
          disabled={disabled}
          aria-label={t("value")}
          data-testid={`match-value-${path}`}
          onChange={(e) => set({ value: e.target.value })}
        />
      )}
      {target.kind === "string" || target.kind === "named" ? (
        <label>
          <input
            type="checkbox"
            checked={
              node.ignoreCase ??
              (node.target === "path" || node.target === "rawPath")
            }
            disabled={disabled}
            data-testid={`match-ignore-case-${path}`}
            onChange={(e) => set({ ignoreCase: e.target.checked })}
          />{" "}
          {t("ignoreCase")}
        </label>
      ) : null}
      {disabled ? null : (
        <span className="matcher-actions">
          <Button
            size="sm"
            variant="ghost"
            data-testid={`node-group-it-${path}`}
            onClick={() =>
              onChange({ kind: "all", children: [node, newMatch()] })
            }
          >
            {t("andAnother")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-testid={`node-negate-${path}`}
            onClick={() => onChange({ kind: "not", child: node })}
          >
            {t("negate")}
          </Button>
        </span>
      )}
      {node.op === "regex" ? (
        <p
          className={verdict === undefined ? "muted" : "warning"}
          role={verdict === undefined ? "status" : "alert"}
          data-testid={`match-regex-verdict-${path}`}
        >
          {verdict === undefined
            ? t("patternAccepted")
            : t("patternRefused", { reason: verdict })}
        </p>
      ) : null}
      {remove}
    </fieldset>
  );
}
