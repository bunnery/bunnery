/**
 * A keyed list of the policy (rate limits, counted rules), hand-built (the
 * user's decision of 2026-11-18): the scope's own items and the ones it
 * inherits, merged by `id` as the control plane merges them
 * (control-plane.md §2.2). An inherited item shows where it comes from and
 * offers **Override** (a copy here, edited) and **Turn off here**
 * (`{ id, mode: "off" }`); one a scope above locked is greyed, "locked by
 * …", with neither. An own item that overrides an inherited one offers
 * **Reset to inherited**; any other, **Remove**. Items are edited in a
 * dialog whose fields come from the item's JSON Schema.
 */
import type { JsonObject, PolicyJson } from "./paths";
import type { SchemaNode } from "./schema";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Dialog } from "../../../kit/components/Dialog";
import { Field } from "../../../kit/components/Field";
import { useText } from "../../../kit/i18n";
import { FieldControl } from "./controls";
import { usePolicyEditor } from "./editorContext";
import { LockedNote, ScopeLink } from "./fields";
import { getAt, isObject, keyedPath, lockedAbove, originOf } from "./paths";
import { controlOf, hintOf, labelOf, propertiesOf } from "./schema";
import { nodeTag } from "./tags";
import { KEYED_ITEMS_TEXT, POLICY_FIELDS_TEXT } from "./text";

/** What a keyed list holds: its messages' keys. */
const NOUN_KEYS = {
  limit: { edit: "editLimit", new: "newLimit", none: "noneLimit" },
  countedRule: {
    edit: "editCountedRule",
    new: "newCountedRule",
    none: "noneCountedRule",
  },
} as const satisfies Record<
  string,
  Record<"edit" | "new" | "none", keyof typeof KEYED_ITEMS_TEXT.messages>
>;

/** A keyed list's kind of item. */
export type KeyedNoun = keyof typeof NOUN_KEYS;

/** The mode an item without one has. */
const DEFAULT_MODE = "enforce";

/** Props of {@link KeyedItems}. */
export interface KeyedItemsProps {
  /** The policy's array, dotted (`limits`, `countedRules`, `requestRules.rules`). */
  section: string;
  /** One item's schema. */
  item: SchemaNode;
  /** A one-line summary of an item. */
  summary: (item: JsonObject) => string;
  /** What it holds (`limit`, `countedRule`), which names it in its text. */
  noun: KeyedNoun;
}

/** One row: an own item, an inherited one, or both (an override). */
interface Row {
  /** The item's id. */
  readonly id: string;
  /** The scope's own item and its index, when it has one. */
  readonly own?: { readonly item: JsonObject; readonly index: number };
  /** The inherited item and the scope it comes from, when there is one. */
  readonly inherited?: { readonly item: JsonObject; readonly origin: string };
  /** The scope above that locked it. */
  readonly lockedBy?: string;
}

/** The items of `value` (an array of objects with ids), with their indexes. */
function itemsOf(
  value: PolicyJson | undefined,
): { item: JsonObject; id: string; index: number }[] {
  return Array.isArray(value)
    ? value.flatMap((item, index) =>
        isObject(item) && typeof item.id === "string"
          ? [{ item, id: item.id, index }]
          : [],
      )
    : [];
}

/** Props of {@link ItemDialog}. */
interface ItemDialogProps {
  /** The item being edited, or `null` when closed. */
  editing: JsonObject | null;
  /** The item's schema. */
  item: SchemaNode;
  /** What the list holds. */
  noun: KeyedNoun;
  /** Whether its id is fixed (an existing item). */
  fixedId: boolean;
  /** Closes it. */
  onClose: () => void;
  /** Saves the item into the working policy. */
  onSave: (item: JsonObject) => void;
}

/** The item editor: a field per schema property. */
function ItemDialog(props: ItemDialogProps) {
  return props.editing === null ? null : (
    <OpenItemDialog
      {...props}
      editing={props.editing}
    />
  );
}

/** The open dialog: its state lasts one opening. */
function OpenItemDialog({
  editing,
  item,
  noun,
  fixedId,
  onClose,
  onSave,
}: ItemDialogProps & { editing: JsonObject }) {
  const [value, setValue] = useState<JsonObject>(editing);
  const t = useText(KEYED_ITEMS_TEXT);
  const tf = useText(POLICY_FIELDS_TEXT);
  const id = typeof value.id === "string" ? value.id : "";
  return (
    <Dialog
      open
      onClose={onClose}
      title={fixedId ? t(NOUN_KEYS[noun].edit, { id }) : t(NOUN_KEYS[noun].new)}
      size="lg"
      footer={
        <>
          <Button
            variant="ghost"
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            data-testid="item-apply"
            disabled={id === ""}
            onClick={() => onSave(value)}
          >
            {t("apply")}
          </Button>
        </>
      }
    >
      <div
        className="policy-item-form"
        data-testid="item-form"
      >
        {Object.entries(propertiesOf(item) ?? {}).map(([key, node]) => {
          const control = controlOf(node);
          const hint = hintOf(node);
          return (
            <Field
              key={key}
              label={labelOf(key)}
              {...(hint === undefined ? {} : { hint })}
            >
              <FieldControl
                control={control}
                label={control.kind === "boolean" ? tf("on") : labelOf(key)}
                value={value[key]}
                disabled={key === "id" && fixedId}
                testId={`item-${key}`}
                onChange={(next) =>
                  setValue((old) => {
                    const copy = { ...old };
                    if (next === undefined) delete copy[key];
                    else copy[key] = next;
                    return copy;
                  })
                }
              />
            </Field>
          );
        })}
      </div>
    </Dialog>
  );
}

/** See the module's description. */
export function KeyedItems({ section, item, summary, noun }: KeyedItemsProps) {
  const editor = usePolicyEditor();
  const t = useText(KEYED_ITEMS_TEXT);
  const tf = useText(POLICY_FIELDS_TEXT);
  const [editing, setEditing] = useState<{
    item: JsonObject;
    fixedId: boolean;
  } | null>(null);
  const sectionPath = section.split(".");
  const own = itemsOf(getAt(editor.working, sectionPath));
  const inherited = itemsOf(
    getAt(editor.effective?.policy, sectionPath),
  ).flatMap(({ item: found, id }) => {
    const origin =
      editor.effective === undefined
        ? undefined
        : originOf(editor.effective, keyedPath(section, id));
    return origin === undefined || origin === editor.scope
      ? []
      : [{ id, item: found, origin }];
  });
  const rows: Row[] = [];
  for (const { id, item: found, origin } of inherited) {
    const mine = own.find((o) => o.item.id === id);
    const lockedBy = lockedAbove(
      editor.effective,
      editor.scope,
      keyedPath(section, id),
    );
    rows.push({
      id,
      inherited: { item: found, origin },
      ...(mine === undefined ? {} : { own: mine }),
      ...(lockedBy === undefined ? {} : { lockedBy }),
    });
  }
  for (const mine of own) {
    if (!rows.some((row) => row.id === mine.item.id))
      rows.push({ id: mine.id, own: mine });
  }
  const current = getAt(editor.working, sectionPath);
  const list = Array.isArray(current) ? current : [];
  /** Puts `next` in place of the own item with its id, or appends it. */
  const save = (next: JsonObject) => {
    const at = own.find((o) => o.item.id === next.id);
    const copy = [...list];
    if (at === undefined) copy.push(next);
    else copy[at.index] = next;
    editor.set(sectionPath, copy);
    setEditing(null);
  };
  const remove = (index: number) => {
    const copy = list.filter((_, i) => i !== index);
    editor.set(sectionPath, copy.length === 0 ? undefined : copy);
  };
  return (
    <div data-testid={`keyed-${section}`}>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">{t("id")}</th>
            <th scope="col">{t("what")}</th>
            <th scope="col">{t("mode")}</th>
            <th scope="col">{t("whereFrom")}</th>
            {editor.canEdit ? (
              <th scope="col">
                <span className="visually-hidden">{t("actions")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const shown = row.own?.item ?? row.inherited!.item;
            const merged = { ...row.inherited?.item, ...row.own?.item };
            const issues = row.own
              ? editor.issuesAt([...sectionPath, row.own.index])
              : [];
            return (
              <tr
                key={row.id}
                data-testid={`item-row-${row.id}`}
                data-state={
                  row.lockedBy !== undefined
                    ? "locked"
                    : row.own === undefined
                      ? "inherited"
                      : row.inherited === undefined
                        ? "own"
                        : "override"
                }
                className={
                  row.lockedBy === undefined ? undefined : "policy-row-locked"
                }
              >
                <td>
                  <code>{row.id}</code>
                </td>
                <td>
                  {summary(merged)}
                  {issues.length === 0 ? null : (
                    <span className="field-error"> {issues.join("; ")}</span>
                  )}
                </td>
                <td>
                  {typeof merged.mode === "string" ? merged.mode : DEFAULT_MODE}
                </td>
                <td data-testid={`item-origin-${row.id}`}>
                  {row.lockedBy !== undefined ? (
                    <LockedNote by={row.lockedBy} />
                  ) : row.inherited === undefined ? (
                    tf("setHere")
                  ) : row.own === undefined ? (
                    tf.rich("inheritedFrom", {
                      scope: nodeTag(
                        <ScopeLink scope={row.inherited.origin} />,
                      ),
                    })
                  ) : (
                    t.rich("overrides", {
                      scope: nodeTag(
                        <ScopeLink scope={row.inherited.origin} />,
                      ),
                    })
                  )}
                </td>
                {editor.canEdit ? (
                  <td className="policy-row-actions">
                    {row.lockedBy !== undefined ? null : row.own ===
                      undefined ? (
                      <>
                        <Button
                          size="sm"
                          data-testid={`item-override-${row.id}`}
                          onClick={() =>
                            setEditing({ item: { ...shown }, fixedId: true })
                          }
                        >
                          {tf("override")}
                        </Button>
                        {merged.mode === "off" ? null : (
                          <Button
                            size="sm"
                            variant="ghost"
                            data-testid={`item-off-${row.id}`}
                            onClick={() => save({ id: row.id, mode: "off" })}
                          >
                            {t("turnOff")}
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          data-testid={`item-edit-${row.id}`}
                          onClick={() =>
                            setEditing({
                              item: { ...row.own!.item },
                              fixedId: true,
                            })
                          }
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`item-remove-${row.id}`}
                          onClick={() => remove(row.own!.index)}
                        >
                          {row.inherited === undefined
                            ? t("remove")
                            : tf("resetToInherited")}
                        </Button>
                      </>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 ? (
        <p
          className="muted"
          data-testid={`keyed-${section}-empty`}
        >
          {t(NOUN_KEYS[noun].none)}
        </p>
      ) : null}
      {editor.canEdit ? (
        <Button
          size="sm"
          data-testid={`item-new-${section}`}
          onClick={() => setEditing({ item: {}, fixedId: false })}
        >
          {t(NOUN_KEYS[noun].new)}
        </Button>
      ) : null}
      <ItemDialog
        editing={editing?.item ?? null}
        fixedId={editing?.fixedId ?? false}
        item={item}
        noun={noun}
        onClose={() => setEditing(null)}
        onSave={save}
      />
    </div>
  );
}
