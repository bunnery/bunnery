/**
 * A diff's changes as a table (a policy diff, an audit entry's): where,
 * before, after. Its cells wrap (the `changes-table` class): a value is
 * one JSON line, often longer than the column, and a table that scrolled
 * sideways would hide the after column behind its before.
 */
import { Table } from "../../kit/components/Table";
import { useText } from "../../kit/i18n";
import { CHANGES_TEXT } from "./changesText";
import type { JsonValue } from "@bunnery/contract";

/** One change. */
export interface ChangeRow {
  /** Where (`limits[id=x].limit`). */
  readonly path: string;
  /** The value before; absent when added. */
  readonly before?: JsonValue;
  /** The value after; absent when removed. */
  readonly after?: JsonValue;
}

/** A value of a diff, in one line. */
function shown(value: JsonValue | undefined): string {
  return value === undefined ? "—" : JSON.stringify(value);
}

/** Props of {@link ChangesTable}. */
export interface ChangesTableProps {
  /** The changes. */
  changes: readonly ChangeRow[];
  /** Its test id. */
  testId: string;
  /** Its accessible name. Default "Changes". */
  label?: string;
}

/** See the module's description. */
export function ChangesTable({ changes, testId, label }: ChangesTableProps) {
  const t = useText(CHANGES_TEXT);
  return (
    <Table
      label={label ?? t("label")}
      testId={testId}
      className="changes-table"
    >
      <thead>
        <tr>
          <th scope="col">{t("where")}</th>
          <th scope="col">{t("before")}</th>
          <th scope="col">{t("after")}</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((change) => (
          <tr key={change.path}>
            <td>
              <code>{change.path}</code>
            </td>
            <td>
              <code>{shown(change.before)}</code>
            </td>
            <td>
              <code>{shown(change.after)}</code>
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
