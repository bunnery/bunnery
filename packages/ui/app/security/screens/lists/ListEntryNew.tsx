/**
 * `/lists/new` (ui.md §4.1): a form adding one entry to the scope's draft
 * (`PUT /policies/:scope/draft`, the whole policy at the revision read,
 * through step-up), after the operator confirms. It needs `policy:draft`.
 *
 * Other screens link here pre-filled (the top offenders, the events
 * drawer): `?scope=<scope>` and **one** subject parameter — `ip` (an
 * address or CIDR range), `country` (ISO 3166-1 alpha-2), `asn`,
 * `userHash` or `apiKeyHash` (an account's key) — with an optional
 * `action` (`allow`, `block`, `challenge`, `drop`) and `reason`. A value
 * that is not valid opens the form with that field empty and flagged (never
 * echoed: a malformed key may be an account id in the wrong parameter);
 * nothing is saved until the operator confirms.
 */
import type { ListAction, ListMode } from "./entries";
import type { Problems } from "./prefill";
import type { EntryField, EntryInput, InputKind } from "./validate";
import type { EnteredAccount } from "./policy";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../../kit/components/ConfirmDialog";
import { Field } from "../../../kit/components/Field";
import {
  Checkbox,
  DateTimeInput,
  Select,
  TextInput,
} from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { useLocation } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { NoAccess } from "../NoAccess";
import { entryKey, LIST_ACTIONS, LIST_MODES } from "./entries";
import { LIST_ENTRY_NEW_TEXT } from "./entryNewText";
import { prefill } from "./prefill";
import { EnteredEcho, EntrySubject } from "./parts";
import { enteredOf, isConflict, usePolicyLists, useSaveDraft } from "./policy";
import { LISTS_VALIDATE_TEXT } from "./text";
import {
  checkEntry,
  INPUT_KIND_KEYS,
  INPUT_KINDS,
  MAX_REASON,
} from "./validate";
import { actionText } from "../../actionText";

/** A `<strong>` tag: the message's tagged words in bold. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** A tag that renders `node` in its place, whatever the message tags. */
function nodeTag(node: ReactNode): () => ReactNode {
  return () => node;
}

/** Props of {@link ListEntryNew}. */
export interface ListEntryNewProps {
  /** The scope on screen. */
  scope: string;
}

/** See the module's description. */
export function ListEntryNew({ scope }: ListEntryNewProps) {
  const t = useText(LIST_ENTRY_NEW_TEXT);
  const canDraft = useCan("policy:draft");
  if (!canDraft) {
    return (
      <NoAccess
        section={t("noAccessSection")}
        scope={scope}
        needs="policy:draft"
      />
    );
  }
  return (
    <EntryForm
      key={scope}
      scope={scope}
    />
  );
}

/** A form value's change, clearing that field's problem. */
type Setter = <K extends keyof EntryInput>(
  field: K,
  value: EntryInput[K],
) => void;

/** The form for one scope. */
function EntryForm({ scope }: ListEntryNewProps) {
  const t = useText(LIST_ENTRY_NEW_TEXT);
  const tv = useText(LISTS_VALIDATE_TEXT);
  const { search } = useLocation();
  const [start] = useState(() => prefill(search));
  const [input, setInput] = useState<EntryInput>(start.input);
  const [problems, setProblems] = useState<Problems>(start.problems);
  const [expiresMs, setExpiresMs] = useState<number | undefined>(undefined);
  const [expiryProblem, setExpiryProblem] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState<EnteredAccount[] | null>(null);
  const data = usePolicyLists(scope);
  const save = useSaveDraft(scope);

  const set: Setter = (field, value) => {
    setInput((old) => {
      const next = { ...old, [field]: value };
      // A country is never allowed: its action must be chosen again.
      if (field === "kind" && value === "country" && old.action === "allow")
        next.action = "";
      return next;
    });
    setProblems((old) => {
      const { [field as EntryField]: _gone, ...rest } = old;
      return rest;
    });
  };

  if (data.pending) return <Spinner label={t("loading")} />;
  if (data.error !== null && data.error !== undefined) {
    return (
      <div className="screen">
        <ErrorView
          error={data.error}
          title={t("loadFailed")}
          onRetry={() => void data.reload()}
        />
      </div>
    );
  }
  const listsHref = `/lists?scope=${encodeURIComponent(scope)}`;
  const withExpiry: EntryInput = {
    ...input,
    expiresAt: expiresMs === undefined ? "" : new Date(expiresMs).toISOString(),
  };
  const checked = checkEntry(withExpiry);
  const entry = checked.ok ? checked.entry : null;

  const submit = () => {
    const found: Problems = checked.ok ? {} : { ...checked.errors };
    if (expiryProblem !== undefined) found.expiresAt = expiryProblem;
    else if (expiresMs !== undefined && expiresMs <= Date.now())
      found.expiresAt = t("alreadyPast");
    if (
      entry !== null &&
      data.lists.some((item) => entryKey(item) === entryKey(entry))
    )
      found.value = tv("alreadyListed");
    setProblems(found);
    if (Object.keys(found).length === 0) setConfirming(true);
  };

  if (saved !== null) {
    return (
      <div
        className="screen lists-new"
        data-testid="lists-new-saved"
      >
        <PageHeader
          breadcrumb={[
            <Link
              key="lists"
              to={listsHref}
            >
              {t("lists")}
            </Link>,
          ]}
          title={t("savedTitle")}
        />
        <p>{t("savedBody", { scope: scopeLabel(scope) })}</p>
        {saved.length === 0 ? null : (
          <EnteredEcho
            accounts={saved}
            onDismiss={() => setSaved([])}
          />
        )}
        <div className="lists-actions">
          <Link
            className="btn btn-primary"
            to={listsHref}
          >
            {t("backToLists")}
          </Link>
        </div>
      </div>
    );
  }

  const kind = input.kind;
  const actions = LIST_ACTIONS.filter(
    (action) => !(action === "allow" && kind === "country"),
  );
  return (
    <div
      className="screen lists-new"
      data-testid="lists-new"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="lists"
            to={listsHref}
          >
            {t("lists")}
          </Link>,
        ]}
        title={t("title", { scope: scopeLabel(scope) })}
        description={t("description")}
      />
      {conflict ? (
        <div
          className="problem-banner"
          role="alert"
          data-testid="lists-conflict"
        >
          <div className="problem-banner-main">
            <p className="problem-banner-title">
              <strong>{t("conflictTitle")}</strong>
            </p>
            <p className="problem-banner-detail">{t("conflictDetail")}</p>
          </div>
          <div className="problem-banner-actions">
            <Button
              size="sm"
              data-testid="lists-reload"
              onClick={() => {
                setConflict(false);
                void data.reload();
              }}
            >
              {t("reload")}
            </Button>
          </div>
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Card title={t("entryCard")}>
          <div className="form-grid">
            <Field
              label={t("kind")}
              error={problems.kind}
              required
            >
              <Select<InputKind | "">
                placeholder={t("chooseKind")}
                value={kind}
                options={[
                  ...(kind === ""
                    ? [{ value: "" as const, label: t("choose") }]
                    : []),
                  ...INPUT_KINDS.map((value) => ({
                    value,
                    label: t(INPUT_KIND_KEYS[value]),
                  })),
                ]}
                onChange={(value) => set("kind", value)}
                className="input--md"
                data-testid="lists-new-kind"
              />
            </Field>
            <Field
              label={t("value")}
              error={problems.value}
              hint={
                kind === "user" || kind === "apiKey"
                  ? t("valueHintAccount")
                  : kind === "userHash" || kind === "apiKeyHash"
                    ? t("valueHintKey")
                    : kind === "country"
                      ? t("valueHintCountry")
                      : kind === "asn"
                        ? t("valueHintAsn")
                        : t("valueHintIp")
              }
              required
            >
              <TextInput
                placeholder={t("valuePlaceholder")}
                value={input.value}
                autoComplete="off"
                spellCheck={false}
                onChange={(value) =>
                  set("value", kind === "country" ? value.toUpperCase() : value)
                }
                data-testid="lists-new-value"
              />
            </Field>
            <Field
              label={t("action")}
              error={problems.action}
              hint={
                kind === "country" ? t("actionHintCountry") : t("actionHint")
              }
              required
            >
              <Select<ListAction | "">
                placeholder={t("chooseAction")}
                value={input.action}
                options={[
                  ...(input.action === ""
                    ? [{ value: "" as const, label: t("choose") }]
                    : []),
                  ...actions.map((value) => ({ value })),
                ]}
                onChange={(value) => set("action", value)}
                className="input--md"
                data-testid="lists-new-action"
              />
            </Field>
            {input.action === "allow" ? (
              <Checkbox
                checked={input.override}
                onChange={(value) => set("override", value)}
                label={t("override")}
                hint={t("overrideHint")}
                data-testid="lists-new-override"
              />
            ) : null}
            <Checkbox
              checked={input.locked}
              onChange={(value) => set("locked", value)}
              label={t("locked")}
              hint={t("lockedHint")}
              data-testid="lists-new-locked"
            />
            <Field
              label={t("paths")}
              error={problems.paths}
              hint={t("pathsHint")}
            >
              <TextInput
                value={input.paths}
                placeholder={t("pathsPlaceholder")}
                onChange={(value) => set("paths", value)}
                data-testid="lists-new-paths"
              />
            </Field>
            <Field
              label={t("expires")}
              error={problems.expiresAt}
              hint={t("expiresHint")}
            >
              <DateTimeInput
                value={expiresMs}
                onChange={(value) => {
                  setExpiresMs(value);
                  setProblems(({ expiresAt: _gone, ...rest }) => rest);
                }}
                onProblem={setExpiryProblem}
                data-testid="lists-new-expires"
              />
            </Field>
            <Field
              label={t("reason")}
              error={problems.reason}
              hint={t("reasonHint")}
            >
              <TextInput
                placeholder={t("reasonPlaceholder")}
                value={input.reason}
                maxLength={MAX_REASON}
                onChange={(value) => set("reason", value)}
                data-testid="lists-new-reason"
              />
            </Field>
            <Field
              label={t("mode")}
              error={problems.mode}
              hint={t("modeHint")}
            >
              <Select<ListMode | "">
                placeholder={t("chooseMode")}
                value={input.mode}
                options={[
                  { value: "", label: t("modeDefault") },
                  ...LIST_MODES.filter((mode) => mode !== "enforce").map(
                    (value) => ({ value }),
                  ),
                ]}
                onChange={(value) => set("mode", value)}
                className="input--md"
                data-testid="lists-new-mode"
              />
            </Field>
          </div>
        </Card>
        <div className="action-bar">
          <div className="action-bar-actions">
            <Link
              className="btn btn-secondary"
              to={listsHref}
            >
              {t("cancel")}
            </Link>
            <Button
              type="submit"
              variant="primary"
              data-testid="lists-new-submit"
            >
              {t("submit")}
            </Button>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={confirming && entry !== null}
        onClose={() => setConfirming(false)}
        title={t("confirmTitle", { scope: scopeLabel(scope) })}
        confirmLabel={t("submit")}
        pendingLabel={t("saving")}
        isApiError={isApiError}
        onConfirm={async () => {
          try {
            const answer = await save(
              { ...data.base, lists: [...data.lists, entry!] },
              data.policy?.draft?.revision ?? null,
            );
            setSaved(enteredOf(answer));
          } catch (error) {
            if (!isConflict(error)) throw error;
            setConflict(true);
          }
        }}
      >
        {entry === null ? null : (
          <p data-testid="lists-new-summary">
            {t.rich("summary", {
              subject: nodeTag(<EntrySubject entry={entry} />),
              action: actionText(entry.action),
              strong: strongTag,
              hasPaths: entry.paths === undefined ? "no" : "yes",
              paths: entry.paths?.join(", ") ?? "",
              hasExpiry: entry.expiresAt === undefined ? "no" : "yes",
              expires: entry.expiresAt ?? "",
            })}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
