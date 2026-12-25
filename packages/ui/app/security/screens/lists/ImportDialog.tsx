/**
 * The lists' CSV import (ui.md §4.1): a file, or text pasted, checked whole
 * ({@link importCsv}) before anything is written. A file with any bad line
 * is refused with every problem listed by line; a good one's entries join
 * the screen's unsaved changes, saved with the draft.
 */
import type { ChangeEvent, ReactNode } from "react";
import type { ListEntryDto } from "./entries";
import type { ImportResult } from "./csv";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Dialog, DialogPresence } from "../../../kit/components/Dialog";
import { Field } from "../../../kit/components/Field";
import { useText } from "../../../kit/i18n";
import { CSV_COLUMNS, importCsv } from "./csv";
import { MAX_IMPORT_ROWS } from "./entries";
import { LISTS_IMPORT_TEXT } from "./listsText";

/** The most problems listed (the rest are counted). */
const SHOWN_PROBLEMS = 100;

/** A `<code>` tag: the message's tagged words as code. */
function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** Props of {@link ImportDialog}. */
export interface ImportDialogProps {
  /** Whether it is showing. */
  open: boolean;
  /** Closes it. */
  onClose: () => void;
  /** The keys already in the scope's lists (a row may not repeat one). */
  existing: ReadonlySet<string>;
  /** Called with a checked file's entries. */
  onImport: (entries: ListEntryDto[]) => void;
}

/** See the module's description. */
export function ImportDialog(props: ImportDialogProps) {
  return (
    <DialogPresence open={props.open}>
      <OpenImportDialog {...props} />
    </DialogPresence>
  );
}

/** The mounted dialog. */
function OpenImportDialog({ onClose, existing, onImport }: ImportDialogProps) {
  const t = useText(LISTS_IMPORT_TEXT);
  const [text, setText] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const check = (csv: string) => setResult(importCsv(csv, existing));
  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    const csv = await file.text();
    setText(csv);
    check(csv);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("title")}
      description={t("description", { max: MAX_IMPORT_ROWS })}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={() => check(text)}>{t("check")}</Button>
          <Button
            variant="primary"
            disabled={result?.ok !== true}
            onClick={() => {
              if (result?.ok === true) {
                onImport(result.entries);
                onClose();
              }
            }}
          >
            {result?.ok === true
              ? t("addCount", { count: result.entries.length })
              : t("add")}
          </Button>
        </>
      }
    >
      <p className="field-hint">
        {t.rich("hint", { columns: CSV_COLUMNS.join(","), code: codeTag })}
      </p>
      <Field label={t("file")}>
        {(control) => (
          <input
            {...control}
            type="file"
            accept=".csv,text/csv,text/plain"
            data-testid="lists-import-file"
            onChange={(event) => void onFile(event)}
          />
        )}
      </Field>
      <Field label={t("paste")}>
        {(control) => (
          <textarea
            placeholder={t("pastePlaceholder")}
            {...control}
            className="input lists-import-text"
            rows={8}
            spellCheck={false}
            value={text}
            data-testid="lists-import-text"
            onChange={(event) => {
              setText(event.target.value);
              setResult(null);
            }}
          />
        )}
      </Field>
      {result === null ? null : result.ok ? (
        <p
          role="status"
          data-testid="lists-import-ok"
        >
          {t("ready", { count: result.entries.length })}
        </p>
      ) : (
        <div
          className="problem-banner"
          role="alert"
          data-testid="lists-import-problems"
        >
          <p className="problem-banner-title">
            <strong>{t("refused", { count: result.problems.length })}</strong>
          </p>
          <ul className="problem-banner-issues">
            {result.problems.slice(0, SHOWN_PROBLEMS).map((problem) => (
              <li
                key={`${problem.line}:${problem.message}`}
                data-testid="lists-import-problem"
              >
                {t("problem", { line: problem.line, message: problem.message })}
              </li>
            ))}
          </ul>
          {result.problems.length > SHOWN_PROBLEMS ? (
            <p>
              {t("more", { count: result.problems.length - SHOWN_PROBLEMS })}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
