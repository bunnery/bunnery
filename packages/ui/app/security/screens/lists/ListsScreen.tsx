/**
 * `/lists` (ui.md §4.1): the scope's list entries — the draft's when there
 * is one (marked as such), else the published head's — with, on a service,
 * the entries it inherits from the scopes above, read-only and named by
 * where they come from. Filterable by kind, action, expiry and origin,
 * searchable by value (an address finds the ranges containing it), paged
 * through the URL. An operator with `policy:draft` removes entries and
 * imports a CSV into unsaved changes, saved as the draft; one with
 * `policy:publish` publishes the saved draft. An element the operator may
 * not use is absent.
 */
import type { ListEntryDto, ListMode } from "./entries";
import type { ListFilters, ListRow } from "./filters";
import type { EnteredAccount } from "./policy";
import type { ApprovalDto, PublishOutcome } from "./PublishDialog";
import type { ReactNode } from "react";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { ConfirmDialog } from "../../../kit/components/ConfirmDialog";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Toolbar } from "../../../kit/components/Toolbar";
import { Field } from "../../../kit/components/Field";
import { Select, TextInput } from "../../../kit/components/inputs";
import { Pager } from "../../../kit/components/Pager";
import { ProblemBanner } from "../../../kit/components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useToast } from "../../../kit/components/toast";
import { clientWindow } from "../../../kit/components/useClientPage";
import { useText } from "../../../kit/i18n";
import { isApiError } from "../../api/errors";
import { download } from "../../components/download";
import { ErrorView } from "../../components/ErrorView";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { useRouter } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { toCsv } from "./csv";
import {
  diffLists,
  entryKey,
  isExpired,
  KIND_KEYS,
  LIST_ACTIONS,
  otherFieldsDiffer,
} from "./entries";
import {
  applyFilters,
  DEFAULT_LIMIT,
  LIMIT_PARAM,
  PAGE_PARAM,
  PAGE_SIZES,
  readFilters,
  readPage,
} from "./filters";
import { ImportDialog } from "./ImportDialog";
import { LISTS_TEXT } from "./listsText";
import { EnteredEcho, EntrySubject } from "./parts";
import {
  enteredOf,
  isConflict,
  groupOf,
  serviceOf,
  usePolicyLists,
  useDiscardDraft,
  useSaveDraft,
} from "./policy";
import { PublishDialog } from "./PublishDialog";
import { actionText } from "../../actionText";
import { operatorTag } from "../../components/operatorTag";

/** Props of {@link ListsScreen}. */
export interface ListsScreenProps {
  /** The scope on screen. */
  scope: string;
}

/** See the module's description. */
export function ListsScreen({ scope }: ListsScreenProps) {
  // Another scope starts afresh: no unsaved change crosses scopes.
  return (
    <ListsView
      key={scope}
      scope={scope}
    />
  );
}

/** The unsaved changes: own entries to remove (by index), entries to add. */
interface Staged {
  /** Indexes into the base list. */
  readonly removed: ReadonlySet<number>;
  /** New entries. */
  readonly added: readonly ListEntryDto[];
}

/** No unsaved change. */
const NOTHING_STAGED: Staged = { removed: new Set(), added: [] };

/** A row as shown: where it is in the base list or the staged additions. */
interface ShownRow extends ListRow {
  /** Its index in the base list (own saved entries). */
  readonly index?: number;
  /** Its index in the staged additions. */
  readonly addedIndex?: number;
  /** Saved, to be removed, or to be added. */
  readonly state: "saved" | "removing" | "adding";
}

/** The expiry choices, each label by its message key. */
const EXPIRY_OPTIONS = [
  { value: "", key: "anyExpiry" },
  { value: "expiring", key: "expiring" },
  { value: "permanent", key: "permanent" },
  { value: "expired", key: "expired" },
] as const;

/** The origin choices, each label by its message key. */
const ORIGIN_OPTIONS = [
  { value: "", key: "anyScope" },
  { value: "own", key: "thisScope" },
  { value: "inherited", key: "inherited" },
] as const;

/** The mode of an entry that names none: the policy's own value, shown as written. */
const DEFAULT_MODE: ListMode = "enforce";

/** A `<strong>` tag: the message's tagged words in bold. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** The `<diff>` tag: what the saved draft changes, as the tests find it. */
function diffTag(children: ReactNode): ReactNode {
  return <span data-testid="lists-diff">{children}</span>;
}

/** The screen for one scope. */
function ListsView({ scope }: ListsScreenProps) {
  const t = useText(LISTS_TEXT);
  const canDraft = useCan("policy:draft");
  const canPublish = useCan("policy:publish");
  const canEstimate = useCan("rules:test");
  const toast = useToast();
  const { location, navigate } = useRouter();
  const [staged, setStaged] = useState<Staged>(NOTHING_STAGED);
  const hasStaged = staged.removed.size > 0 || staged.added.length > 0;
  const data = usePolicyLists(scope, !hasStaged);
  const save = useSaveDraft(scope);
  const discard = useDiscardDraft(scope);
  const [echo, setEcho] = useState<EnteredAccount[]>([]);
  const [conflict, setConflict] = useState<"draft" | "head" | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // Expiry is judged as of the screen's opening.
  const [now] = useState(() => Date.now());
  const filters = readFilters(location.search);
  const { page, limit } = readPage(location.search);

  /** Sets URL parameters (empty removes one); a filter starts the list again. */
  const setParams = (changes: Record<string, string>) => {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === "") params.delete(key);
      else params.set(key, value);
    }
    if (!(PAGE_PARAM in changes)) params.delete(PAGE_PARAM);
    const query = params.toString();
    navigate(`${location.path ?? "/lists"}${query === "" ? "" : `?${query}`}`, {
      replace: true,
    });
  };
  const setFilter = (name: keyof ListFilters, value: string) =>
    setParams({ [name]: value });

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
  const draft = data.policy?.draft ?? null;
  const head = data.policy?.head ?? null;
  const own: ShownRow[] = data.lists.map((entry, index) => ({
    entry,
    origin: scope,
    own: true,
    index,
    state: staged.removed.has(index) ? "removing" : "saved",
  }));
  const added: ShownRow[] = staged.added.map((entry, addedIndex) => ({
    entry,
    origin: scope,
    own: true,
    addedIndex,
    state: "adding",
  }));
  const inherited: ShownRow[] = data.inherited.map((row) => ({
    ...row,
    state: "saved",
  }));
  const everything = [...added, ...own, ...inherited];
  const rows = applyFilters(everything, filters, now) as ShownRow[];
  const slice = clientWindow(rows.length, {
    offset: (page - 1) * limit,
    limit,
  });
  const shown = rows.slice(slice.offset, slice.offset + slice.limit);
  const working = [
    ...data.lists.filter((_, index) => !staged.removed.has(index)),
    ...staged.added,
  ];
  const existingKeys = new Set(working.map(entryKey));
  const diff = draft === null ? null : diffLists(data.headLists, data.lists);
  const otherChanges =
    draft !== null && otherFieldsDiffer(data.head, data.base);
  const draftChanges =
    diff !== null &&
    (diff.added > 0 || diff.removed > 0 || diff.changed > 0 || otherChanges);
  const diffText =
    diff === null
      ? ""
      : draftChanges
        ? t("diff", {
            added: diff.added,
            removed: diff.removed,
            changed: diff.changed,
            others: otherChanges ? "changed" : "same",
          })
        : t("noDiff");

  const saveStaged = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const answer = await save(
        { ...data.base, lists: working },
        draft?.revision ?? null,
      );
      setStaged(NOTHING_STAGED);
      setEcho(enteredOf(answer));
      toast.success(t("draftSaved"));
    } catch (error) {
      if (isConflict(error)) setConflict("draft");
      else setSaveError(error);
    } finally {
      setSaving(false);
    }
  };
  const reloadAfterConflict = () => {
    setStaged(NOTHING_STAGED);
    setConflict(null);
    setSaveError(null);
    void data.reload();
  };
  const onPublished = (outcome: PublishOutcome) => {
    setPublishOpen(false);
    if (outcome.kind === "approval") setApproval(outcome.approval);
    else toast.success(t("published", { number: outcome.number }));
    void data.reload();
  };
  const exportCsv = () => {
    const entries = rows
      .filter((row) => row.own && row.state !== "removing")
      .map((row) => row.entry);
    const { text, skipped } = toCsv(entries);
    download(`lists-${scope.replace(":", "-")}.csv`, text, "text/csv");
    if (skipped > 0) {
      toast.info(t("notExported", { count: skipped }));
    }
  };
  const removeRow = (row: ShownRow) => {
    const { addedIndex, index } = row;
    if (addedIndex !== undefined) {
      setStaged((old) => ({
        ...old,
        added: old.added.filter((_, at) => at !== addedIndex),
      }));
      return;
    }
    if (index === undefined) return;
    setStaged((old) => {
      const removed = new Set(old.removed);
      if (removed.has(index)) removed.delete(index);
      else removed.add(index);
      return { ...old, removed };
    });
  };

  return (
    <div
      className="screen lists-screen"
      data-testid="lists"
    >
      <PageHeader
        title={t("title", { scope: scopeLabel(scope) })}
        badges={
          draft === null ? null : (
            <Badge
              tone="warning"
              testId="lists-draft-badge"
            >
              {t("draft")}
            </Badge>
          )
        }
        actions={
          <>
            <Button
              size="sm"
              onClick={exportCsv}
              data-testid="lists-export"
            >
              {t("exportCsv")}
            </Button>
            {canDraft ? (
              <Button
                size="sm"
                onClick={() => setImportOpen(true)}
                data-testid="lists-import"
              >
                {t("importCsv")}
              </Button>
            ) : null}
            {canDraft ? (
              <Link
                className="btn btn-primary btn-sm"
                to={`/lists/new?scope=${encodeURIComponent(scope)}`}
                data-testid="lists-add"
              >
                {t("addEntry")}
              </Link>
            ) : null}
          </>
        }
      />

      <div
        className="lists-draft-bar notice"
        data-testid="lists-draft-bar"
      >
        {hasStaged ? (
          <>
            <p data-testid="lists-unsaved">
              {t.rich("unsaved", {
                added: staged.added.length,
                removed: staged.removed.size,
                strong: strongTag,
              })}
            </p>
            <div className="lists-bar-actions">
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void saveStaged()}
                data-testid="lists-save"
              >
                {saving ? t("saving") : t("saveDraft")}
              </Button>
              <Button
                disabled={saving}
                onClick={() => setStaged(NOTHING_STAGED)}
                data-testid="lists-discard-changes"
              >
                {t("discardChanges")}
              </Button>
            </div>
          </>
        ) : draft === null ? (
          <p data-testid="lists-source">
            {head === null
              ? t("nothingPublished")
              : t("showingPublished", { number: head.number })}
          </p>
        ) : (
          <>
            <p data-testid="lists-source">
              {head === null
                ? t.rich("savedDraftUnpublished", {
                    revision: draft.revision,
                    by: operatorTag(draft.updatedBy),
                    summary: diffText,
                    strong: strongTag,
                    diff: diffTag,
                  })
                : t.rich("savedDraft", {
                    revision: draft.revision,
                    by: operatorTag(draft.updatedBy),
                    number: head.number,
                    summary: diffText,
                    strong: strongTag,
                    diff: diffTag,
                  })}
            </p>
            <div className="lists-bar-actions">
              {canPublish && draftChanges ? (
                <Button
                  variant="primary"
                  onClick={() => setPublishOpen(true)}
                  data-testid="lists-publish"
                >
                  {t("publish")}
                </Button>
              ) : null}
              {canDraft && draftChanges ? (
                <Button
                  onClick={() => setDiscardOpen(true)}
                  data-testid="lists-discard-draft"
                >
                  {t("discardDraft")}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {conflict !== null ? (
        <div
          className="problem-banner"
          role="alert"
          data-testid="lists-conflict"
        >
          <div className="problem-banner-main">
            <p className="problem-banner-title">
              <strong>
                {conflict === "draft"
                  ? t("draftConflictTitle")
                  : t("headConflictTitle")}
              </strong>
            </p>
            <p className="problem-banner-detail">
              {conflict === "draft"
                ? t("draftConflictDetail")
                : t("headConflictDetail")}
            </p>
          </div>
          <div className="problem-banner-actions">
            <Button
              size="sm"
              onClick={reloadAfterConflict}
              data-testid="lists-reload"
            >
              {t("reload")}
            </Button>
          </div>
        </div>
      ) : null}
      {saveError === null ? null : (
        <ProblemBanner
          error={saveError}
          title={t("saveFailed")}
          isApiError={isApiError}
          onDismiss={() => setSaveError(null)}
        />
      )}
      {echo.length === 0 ? null : (
        <EnteredEcho
          accounts={echo}
          onDismiss={() => setEcho([])}
        />
      )}
      {approval === null ? null : (
        <div
          className="notice"
          role="status"
          data-testid="lists-approval"
        >
          <p>
            {t.rich("approvalOpened", {
              id: approval.id,
              status: approval.status,
              expires: new Date(approval.expiresAt).toISOString(),
              strong: strongTag,
            })}
          </p>
          {approval.dangerous.length > 0 ? (
            <p>
              {t("approvalDangerous", {
                items: approval.dangerous.join("; "),
              })}
            </p>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setApproval(null)}
          >
            {t("dismiss")}
          </Button>
        </div>
      )}
      {data.inheritedError === null ||
      data.inheritedError === undefined ? null : (
        <ProblemBanner
          error={data.inheritedError}
          title={t("inheritedFailed")}
          isApiError={isApiError}
        />
      )}

      <Toolbar
        label={t("filters")}
        search={
          <>
            <Field label={t("search")}>
              <TextInput
                type="search"
                value={filters.q}
                placeholder={t("searchPlaceholder")}
                onChange={(value) => setFilter("q", value)}
                data-testid="lists-search"
              />
            </Field>
          </>
        }
        filters={
          <>
            <Field label={t("kind")}>
              <Select
                placeholder={t("chooseKind")}
                value={filters.kind}
                options={[
                  { value: "", label: t("anyKind") },
                  ...Object.entries(KIND_KEYS).map(([value, key]) => ({
                    value,
                    label: t(key),
                  })),
                ]}
                onChange={(value) => setFilter("kind", value)}
                data-testid="lists-filter-kind"
              />
            </Field>
            <Field label={t("action")}>
              <Select
                placeholder={t("chooseAction")}
                value={filters.action}
                options={[
                  { value: "", label: t("anyAction") },
                  ...LIST_ACTIONS.map((value) => ({ value })),
                ]}
                onChange={(value) => setFilter("action", value)}
                data-testid="lists-filter-action"
              />
            </Field>
            <Field label={t("expiry")}>
              <Select
                placeholder={t("chooseExpiry")}
                value={filters.expiry}
                options={EXPIRY_OPTIONS.map(({ value, key }) => ({
                  value,
                  label: t(key),
                }))}
                onChange={(value) => setFilter("expiry", value)}
                data-testid="lists-filter-expiry"
              />
            </Field>
          </>
        }
        {...(serviceOf(scope) === null && groupOf(scope) === null
          ? {}
          : {
              more: (
                <Field label={t("origin")}>
                  <Select
                    placeholder={t("chooseOrigin")}
                    value={filters.origin}
                    options={ORIGIN_OPTIONS.map(({ value, key }) => ({
                      value,
                      label: t(key),
                    }))}
                    onChange={(value) => setFilter("origin", value)}
                    data-testid="lists-filter-origin"
                  />
                </Field>
              ),
              activeCount: filters.origin === "" ? 0 : 1,
            })}
      />

      {rows.length === 0 ? (
        <EmptyState
          title={everything.length === 0 ? t("empty") : t("noMatch")}
          description={
            everything.length === 0 ? t("emptyDetail") : t("noMatchDetail")
          }
          {...(canDraft && everything.length === 0
            ? {
                action: (
                  <Link
                    className="btn btn-secondary btn-sm"
                    to={`/lists/new?scope=${encodeURIComponent(scope)}`}
                  >
                    {t("addEntry")}
                  </Link>
                ),
              }
            : {})}
        />
      ) : (
        <>
          <Table label={t("table", { scope: scopeLabel(scope) })}>
            <thead>
              <tr>
                <th scope="col">{t("colSubject")}</th>
                <th scope="col">{t("action")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colOverride")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("colLocked")}
                </th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colMode")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("colPaths")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("origin")}
                </th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colExpires")}
                </th>
                <th scope="col">{t("colReason")}</th>
                {canDraft ? (
                  <th scope="col">
                    <span className="visually-hidden">{t("colActions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <EntryRow
                  key={
                    row.addedIndex !== undefined
                      ? `added:${row.addedIndex}`
                      : row.own
                        ? `own:${row.index}`
                        : `inherited:${row.origin}:${entryKey(row.entry)}`
                  }
                  row={row}
                  now={now}
                  canDraft={canDraft}
                  onRemove={() => removeRow(row)}
                />
              ))}
            </tbody>
          </Table>
          {slice.paged || page > 1 ? (
            <Pager
              offset={slice.offset}
              limit={slice.limit}
              total={rows.length}
              itemCount={shown.length}
              pageSizes={PAGE_SIZES}
              maxPageSize={PAGE_SIZES.at(-1)}
              label={t("pages")}
              onChange={(move) =>
                setParams({
                  [PAGE_PARAM]:
                    move.offset === 0
                      ? ""
                      : String(Math.floor(move.offset / move.limit) + 1),
                  [LIMIT_PARAM]:
                    move.limit === DEFAULT_LIMIT ? "" : String(move.limit),
                })
              }
            />
          ) : null}
        </>
      )}

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        existing={existingKeys}
        onImport={(entries) =>
          setStaged((old) => ({ ...old, added: [...old.added, ...entries] }))
        }
      />
      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        scope={scope}
        expectedHead={head?.id ?? null}
        summary={diffText}
        canEstimate={canEstimate}
        onPublished={onPublished}
        onConflict={() => {
          setPublishOpen(false);
          setConflict("head");
        }}
      />
      <ConfirmDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title={t("discardTitle")}
        description={
          head === null
            ? t("discardUnpublished")
            : t("discardBody", { number: head.number })
        }
        confirmLabel={t("discardDraft")}
        variant="danger"
        isApiError={isApiError}
        onConfirm={async () => {
          if (draft !== null) await discard(draft.revision);
          toast.success(t("draftDiscarded"));
        }}
      />
    </div>
  );
}

/** Props of {@link EntryRow}. */
interface EntryRowProps {
  /** The row. */
  row: ShownRow;
  /** The time expiry is judged at, epoch ms. */
  now: number;
  /** Whether the operator may change the draft. */
  canDraft: boolean;
  /** Removes the entry (or undoes its removal, or drops an unsaved one). */
  onRemove: () => void;
}

/** One entry. */
function EntryRow({ row, now, canDraft, onRemove }: EntryRowProps) {
  const t = useText(LISTS_TEXT);
  const { entry } = row;
  const expired = isExpired(entry, now);
  return (
    <tr
      data-testid="lists-row"
      data-origin={row.own ? "own" : "inherited"}
      data-state={row.state}
      className={row.state === "removing" ? "lists-row-removing" : undefined}
    >
      <td>
        <EntrySubject entry={entry} />
      </td>
      <td>
        <Badge
          tone={
            entry.action === "allow"
              ? "success"
              : entry.action === "challenge" || entry.action === "captcha"
                ? "warning"
                : "danger"
          }
        >
          {actionText(entry.action)}
        </Badge>
      </td>
      <td>{entry.override === true ? t("yes") : ""}</td>
      <td>
        {entry.locked === true ? (
          <Badge tone="accent">{t("colLocked")}</Badge>
        ) : (
          ""
        )}
      </td>
      <td>{entry.mode ?? DEFAULT_MODE}</td>
      <td>
        {entry.paths === undefined ? t("allPaths") : entry.paths.join(", ")}
      </td>
      <td data-testid="lists-row-origin">
        {!row.own ? (
          <>
            {scopeLabel(row.origin)}{" "}
            <span className="muted">
              {entry.locked === true ? t("lockedReadOnly") : t("readOnly")}
            </span>
          </>
        ) : row.state === "adding" ? (
          <Badge tone="info">{t("unsavedBadge")}</Badge>
        ) : (
          t("thisScope")
        )}
      </td>
      <td>
        {entry.expiresAt ?? t("never")}
        {expired ? (
          <>
            {" "}
            <Badge tone="neutral">{t("expired")}</Badge>
          </>
        ) : null}
      </td>
      <td className="lists-reason">{entry.reason ?? ""}</td>
      {canDraft ? (
        <td>
          {row.own ? (
            <Button
              size="sm"
              variant={row.state === "removing" ? "secondary" : "ghost"}
              onClick={onRemove}
              data-testid="lists-remove"
            >
              {row.state === "removing" ? t("undo") : t("remove")}
            </Button>
          ) : null}
        </td>
      ) : null}
    </tr>
  );
}
