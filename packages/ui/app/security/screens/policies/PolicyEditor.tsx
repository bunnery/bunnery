/**
 * `/policies` (ui.md §3): a scope's policy editor. One section per layer
 * (the kit's SectionNav: a column of links beside the form from 1024 px,
 * layout PR 5d), the actions in a sticky action bar at the foot of the
 * section's column (so it never covers the nav's links), each
 * field showing what is set here, what is inherited and from where, and
 * what a scope above locked (the published effective policy's `origins` and
 * `locked`, PR-AN2). Edits collect as unsaved changes over the draft (else
 * the published version); **Save draft** writes them at the revision read
 * (a `409` when someone saved first; a `422`'s issues are shown on their
 * fields), **Discard draft** drops the draft, and **Publish** (U3's dialog:
 * an impact estimate, a typed confirmation for a dangerous change, a
 * step-up, or an approval) puts the saved draft in force, with the crawler
 * conflicts the agents report above it. The draft's changes against the
 * published version are listed; the version history is a link away. Every
 * tab can switch to JSON over its keys. An element the operator may not
 * use is absent.
 */
import type { ApprovalDto, PublishOutcome } from "../lists/PublishDialog";
import type { SecurityPolicy } from "../../api/routes.gen";
import type { JsonObject, PolicyPath } from "./paths";
import type { PolicyEditorState } from "./editorContext";
import type { SchemaNode } from "./schema";
import type { PolicyTab } from "./sections";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { JsonEditor } from "../../../kit/components/JsonEditor";
import { ProblemBanner } from "../../components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { PageHeader } from "../../../kit/components/PageHeader";
import { SectionNav } from "../../../kit/components/SectionNav";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { useCan, useGlobalCanFn } from "../../meta/hooks";
import { Link } from "../../router";
import { useRouter } from "../../routing";
import { scopeLabel, SCOPE_PARAM } from "../../scope/scope";
import {
  isConflict,
  listsKeys,
  useDiscardDraft,
  usePolicyLists,
  useSaveDraft,
} from "../lists/policy";
import { PublishDialog } from "../lists/PublishDialog";
import { dryRunCount } from "../services/figures";
import { ConflictList } from "./ConflictList";
import { useCrawlerConflicts } from "./crawlers";
import { CaptchaTabSection } from "../lazy";
import { CrawlersTab } from "./CrawlersTab";
import { DraftEffect } from "./DraftEffect";
import { PolicyEditorContext, usePolicyEditor } from "./editorContext";
import { SchemaFields } from "./fields";
import { KeyedItems } from "./KeyedItems";
import { LadderTab } from "./LadderTab";
import { dotted, setAt } from "./paths";
import { RuleEditorSlot } from "./RuleEditorSlot";
import { propertiesOf } from "./schema";
import { usePolicySchema } from "./useSchema";
import { pick, POLICY_TABS, tabOf } from "./sections";
import { countedSummary, limitSummary } from "./summaries";
import { POLICY_CHANGES_TEXT } from "./changesText";
import { linkTag, strongTag } from "./tags";
import { POLICY_EDITOR_TEXT, POLICY_TABS_TEXT, tabLabel } from "./text";

/** Props of {@link PolicyEditor}. */
export interface PolicyEditorProps {
  /** The scope edited. */
  scope: string;
}

/** A schema node of the policy's top-level `key`. */
function nodeOf(schema: SchemaNode, key: string): SchemaNode {
  return propertiesOf(schema)?.[key] ?? {};
}

/** The JSON form of a tab: its keys as set here, and the published effective values beside. */
function TabJson({ tab }: { tab: PolicyTab }) {
  const editor = usePolicyEditor();
  const t = useText(POLICY_EDITOR_TEXT);
  const tabs = useText(POLICY_TABS_TEXT);
  const keys = tab.kind === "json" ? null : tab.keys;
  const [text, setText] = useState(() =>
    JSON.stringify(
      keys === null ? editor.working : pick(editor.working, keys),
      null,
      2,
    ),
  );
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div
      className="policy-json"
      data-testid="tab-json"
    >
      <JsonEditor
        placeholder={t("jsonPlaceholder")}
        value={text}
        aria-label={t("tabJson", { tab: tabLabel(tabs, tab) })}
        rows={18}
        readOnly={!editor.canEdit}
        onChange={(state) => {
          setText(state.text);
          if (state.error !== null) return;
          if (
            typeof state.value !== "object" ||
            state.value === null ||
            Array.isArray(state.value)
          ) {
            setProblem(t("notObject"));
            return;
          }
          const value = state.value as JsonObject;
          const outside =
            keys === null
              ? []
              : Object.keys(value).filter((key) => !keys.includes(key));
          if (outside.length > 0) {
            setProblem(
              t("outsideKeys", {
                keys: keys!.join(", "),
                outside: outside.join(", "),
              }),
            );
            return;
          }
          setProblem(null);
          if (keys === null) editor.set([], value);
          else for (const key of keys) editor.set([key], value[key]);
        }}
      />
      {problem === null ? null : (
        <p
          className="field-error"
          data-testid="tab-json-problem"
        >
          {problem}
        </p>
      )}
      {editor.effective === undefined ? null : (
        <details>
          <summary>{t("effectiveValues")}</summary>
          <pre data-testid="tab-json-effective">
            {JSON.stringify(
              keys === null
                ? editor.effective.policy
                : pick(editor.effective.policy, keys),
              null,
              2,
            )}
          </pre>
        </details>
      )}
    </div>
  );
}

/** The draft's changes against the published version. */
function DraftChanges({
  scope,
  revision,
}: {
  scope: string;
  revision: number;
}) {
  const { client } = useSecurityClient();
  const t = useText(POLICY_EDITOR_TEXT);
  const tc = useText(POLICY_CHANGES_TEXT);
  const diff = useQuery({
    queryKey: [...listsKeys.all(scope), "diff", revision],
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/policies/:scope/diff", {
          params: { scope },
          query: { from: "head", to: "draft" },
          signal,
        }),
      ),
  });
  if (diff.isError)
    return (
      <ProblemBanner
        error={diff.error}
        title={t("changesFailed")}
      />
    );
  if (diff.data === undefined) return <Spinner label={t("changesLoading")} />;
  return diff.data.changes.length === 0 ? (
    <p data-testid="draft-changes-none">{t("changesNone")}</p>
  ) : (
    <ul
      className="policy-changes"
      data-testid="draft-changes"
    >
      {diff.data.changes.map((change) => (
        <li
          key={change.path}
          data-testid="draft-change"
        >
          <code>{change.path}</code>:{" "}
          {change.before === undefined ? (
            <span>{tc("added", { value: JSON.stringify(change.after) })}</span>
          ) : change.after === undefined ? (
            <span>
              {tc("removed", { value: JSON.stringify(change.before) })}
            </span>
          ) : (
            <span>
              {tc("changed", {
                before: JSON.stringify(change.before),
                after: JSON.stringify(change.after),
              })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** See the module's description. */
export function PolicyEditor({ scope }: PolicyEditorProps) {
  const canDraft = useCan("policy:draft");
  const canPublish = useCan("policy:publish");
  const canEstimate = useCan("rules:test");
  const canAgents = useGlobalCanFn()("agents:read");
  const toast = useToast();
  const t = useText(POLICY_EDITOR_TEXT);
  const tabs = useText(POLICY_TABS_TEXT);
  const [edits, setEdits] = useState<JsonObject | null>(null);
  const data = usePolicyLists(scope, edits === null);
  const schema = usePolicySchema();
  const save = useSaveDraft(scope);
  const discard = useDiscardDraft(scope);
  const conflicts = useCrawlerConflicts(scope, canAgents);
  const [issues, setIssues] = useState<
    readonly { path: string; message: string }[]
  >([]);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [conflict, setConflict] = useState<"draft" | "head" | null>(null);
  const [saving, setSaving] = useState(false);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [jsonTabs, setJsonTabs] = useState<ReadonlySet<string>>(new Set());
  const working = edits ?? data.base;
  const effective = data.effective;
  const editor = useMemo<PolicyEditorState>(
    () => ({
      scope,
      working,
      effective:
        effective === undefined
          ? undefined
          : {
              policy: effective.policy,
              origins: effective.origins,
              locked: effective.locked,
            },
      canEdit: canDraft,
      set: (path: PolicyPath, value: unknown) =>
        setEdits((old) =>
          path.length === 0
            ? (value as JsonObject)
            : setAt(old ?? data.base, path, value),
        ),
      issuesAt: (path: PolicyPath) =>
        issues
          .filter((issue) => issue.path === dotted(path))
          .map((issue) => issue.message),
    }),
    [scope, working, effective, canDraft, data.base, issues],
  );

  if (data.pending || schema.isPending) return <Spinner label={t("loading")} />;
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
  if (schema.isError) {
    return (
      <div className="screen">
        <ErrorView
          error={schema.error}
          title={t("schemaFailed")}
          onRetry={() => void schema.refetch()}
        />
      </div>
    );
  }
  const root = schema.data;
  const draft = data.policy?.draft ?? null;
  const head = data.policy?.head ?? null;
  const dirty = edits !== null;
  const dryRun = dryRunCount(working);

  const saveEdits = async () => {
    setSaving(true);
    setSaveError(null);
    setIssues([]);
    try {
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the generic editor's JSON, checked by the control plane on save; its 422 issues map back to the fields; removed when the security UI is retyped
      await save(working as SecurityPolicy, draft?.revision ?? null);
      setEdits(null);
      toast.success(t("saved"));
    } catch (error) {
      if (isConflict(error)) setConflict("draft");
      else {
        if (isApiError(error) && error.status === 422)
          setIssues(
            error.issues.map((issue) => ({
              path: issue.path.replace(/^policy\./, ""),
              message: issue.message,
            })),
          );
        setSaveError(error);
      }
    } finally {
      setSaving(false);
    }
  };
  const reloadAfterConflict = () => {
    setEdits(null);
    setConflict(null);
    setSaveError(null);
    setIssues([]);
    void data.reload();
  };
  const onPublished = (outcome: PublishOutcome) => {
    setPublishOpen(false);
    if (outcome.kind === "approval") setApproval(outcome.approval);
    else toast.success(t("published", { number: outcome.number }));
    void data.reload();
  };
  const scopeQuery = `${SCOPE_PARAM}=${encodeURIComponent(scope)}`;

  const content = (tab: PolicyTab) => {
    if (jsonTabs.has(tab.id) || tab.kind === "json")
      return <TabJson tab={tab} />;
    switch (tab.kind) {
      case "lists": {
        const own = Array.isArray(working.lists) ? working.lists.length : 0;
        return (
          <div
            className="policy-tab"
            data-testid="tab-lists"
          >
            <p>
              {t.rich("listsSummary", {
                own,
                inherited: data.inherited.length,
                link: linkTag(`/lists?${scopeQuery}`, "lists-link"),
              })}
            </p>
          </div>
        );
      }
      case "crawlers":
        return <CrawlersTab node={nodeOf(root, "crawlers")} />;
      case "limits":
        return (
          <div
            className="policy-tab"
            data-testid="tab-limits"
          >
            <KeyedItems
              section="limits"
              item={
                (nodeOf(root, "limits").items as SchemaNode | undefined) ?? {}
              }
              noun="limit"
              summary={limitSummary}
            />
            <SchemaFields
              node={{
                type: "object",
                properties: pick(propertiesOf(root), ["presets"]),
              }}
              path={[]}
            />
          </div>
        );
      case "counted":
        return (
          <div
            className="policy-tab"
            data-testid="tab-counted"
          >
            <KeyedItems
              section="countedRules"
              item={
                (nodeOf(root, "countedRules").items as
                  SchemaNode | undefined) ?? {}
              }
              noun="countedRule"
              summary={countedSummary}
            />
            <LadderTab node={nodeOf(root, "ladder")} />
            <SchemaFields
              node={{
                type: "object",
                properties: pick(propertiesOf(root), ["bans"]),
              }}
              path={[]}
            />
          </div>
        );
      case "captcha":
        return <CaptchaTabSection />;
      case "rules":
        return (
          <RuleEditorSlot
            node={nodeOf(root, "requestRules")}
            canTest={canEstimate}
          />
        );
      default:
        return (
          <div
            className="policy-tab"
            data-testid={`tab-${tab.id}`}
          >
            <SchemaFields
              node={{
                type: "object",
                properties: pick(propertiesOf(root), tab.keys),
              }}
              path={[]}
            />
          </div>
        );
    }
  };

  return (
    <PolicyEditorContext value={editor}>
      <div
        className="screen policy-editor"
        data-testid="policy-editor"
      >
        <PageHeader
          title={t("title", { scope: scopeLabel(scope) })}
          actions={
            <Link
              className="btn btn-secondary btn-sm"
              to={`/policies/versions?${scopeQuery}`}
              data-testid="versions-link"
            >
              {t("versions")}
            </Link>
          }
        />
        {conflict === null ? null : (
          <div
            className="notice"
            role="alert"
            data-testid="policy-conflict"
          >
            <p>
              {conflict === "draft" ? t("conflictDraft") : t("conflictHead")}
            </p>
            <Button
              size="sm"
              onClick={reloadAfterConflict}
            >
              {t("reload")}
            </Button>
          </div>
        )}
        {saveError === null ? null : (
          <ProblemBanner
            error={saveError}
            title={t("notSaved")}
            onDismiss={() => setSaveError(null)}
          />
        )}
        {issues.length === 0 ? null : (
          <ul
            className="field-error"
            data-testid="policy-issues"
          >
            {issues.map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>
                <code>{issue.path || t("wholePolicy")}</code>: {issue.message}
              </li>
            ))}
          </ul>
        )}
        {approval === null ? null : (
          <div
            className="notice"
            role="status"
            data-testid="policy-approval"
          >
            <p>
              {t.rich("approvalOpened", {
                id: approval.id,
                status: approval.status,
                strong: strongTag,
              })}
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setApproval(null)}
            >
              {t("dismiss")}
            </Button>
          </div>
        )}
        {draft === null ? null : (
          <Card title={t("changesTitle")}>
            <DraftChanges
              scope={scope}
              revision={draft.revision}
            />
            {dirty ? <p className="muted">{t("unsavedNotListed")}</p> : null}
            {scope.startsWith("service:") ? null : (
              <>
                <h3>{t("effectHeading")}</h3>
                <DraftEffect
                  scope={scope}
                  revision={draft.revision}
                />
              </>
            )}
          </Card>
        )}
        <SectionNav
          param="tab"
          defaultValue={POLICY_TABS[0].id}
          label={t("layers")}
          testId="policy-sections"
          items={POLICY_TABS.map((tab) => ({
            value: tab.id,
            label: tabLabel(tabs, tab),
          }))}
        >
          <TabBody
            jsonTabs={jsonTabs}
            setJsonTabs={setJsonTabs}
            content={content}
          />
          <div
            className="action-bar"
            data-testid="policy-bar"
          >
            <p data-testid="policy-source">
              {draft !== null
                ? head === null
                  ? t("sourceDraftNoHead", { revision: draft.revision })
                  : t("sourceDraftOverHead", {
                      revision: draft.revision,
                      head: head.number,
                    })
                : head !== null
                  ? t("sourceHead", { head: head.number })
                  : t("sourceNone")}{" "}
              {dryRun > 0 ? t("dryRun", { count: dryRun }) : ""}
            </p>
            <div className="action-bar-actions">
              {dirty ? (
                <span
                  className="badge"
                  data-testid="policy-unsaved"
                >
                  {t("unsaved")}
                </span>
              ) : null}
              {canDraft && dirty ? (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="policy-save"
                    disabled={saving}
                    onClick={() => void saveEdits()}
                  >
                    {saving ? t("saving") : t("saveDraft")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="policy-forget"
                    onClick={() => {
                      setEdits(null);
                      setIssues([]);
                    }}
                  >
                    {t("forget")}
                  </Button>
                </>
              ) : null}
              {canDraft && draft !== null && !dirty ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="policy-discard"
                  onClick={() => setDiscardOpen(true)}
                >
                  {t("discardDraft")}
                </Button>
              ) : null}
              {canPublish && draft !== null && !dirty ? (
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="policy-publish"
                  onClick={() => setPublishOpen(true)}
                >
                  {t("publish")}
                </Button>
              ) : null}
            </div>
          </div>
        </SectionNav>
        <PublishDialog
          open={publishOpen}
          onClose={() => setPublishOpen(false)}
          scope={scope}
          expectedHead={head?.id ?? null}
          summary={t("publishSummary")}
          canEstimate={canEstimate}
          onPublished={onPublished}
          onConflict={() => {
            setPublishOpen(false);
            setConflict("head");
          }}
          {...(conflicts.data === undefined ||
          conflicts.data.conflicts.length === 0
            ? {}
            : {
                notice: (
                  <ConflictList
                    report={conflicts.data}
                    testId="publish-conflicts"
                  />
                ),
              })}
        />
        <ConfirmDialog
          open={discardOpen}
          onClose={() => setDiscardOpen(false)}
          title={t("discardTitle")}
          description={
            head === null
              ? t("discardNoHead")
              : t("discardHead", { head: head.number })
          }
          confirmLabel={t("discard")}
          pendingLabel={t("discarding")}
          variant="danger"
          onConfirm={async () => {
            try {
              await discard(draft!.revision);
            } catch (error) {
              if (isConflict(error)) {
                setDiscardOpen(false);
                setConflict("draft");
                return;
              }
              throw error;
            }
            setDiscardOpen(false);
            toast.success(t("discarded"));
          }}
        />
      </div>
    </PolicyEditorContext>
  );
}

/** The selected layer's body, with its switch to JSON (inside the section nav's section). */
function TabBody({
  jsonTabs,
  setJsonTabs,
  content,
}: {
  jsonTabs: ReadonlySet<string>;
  setJsonTabs: (next: ReadonlySet<string>) => void;
  content: (tab: PolicyTab) => ReactNode;
}) {
  const { location } = useRouter();
  const t = useText(POLICY_EDITOR_TEXT);
  const tab = tabOf(new URLSearchParams(location.search).get("tab"));
  const json = jsonTabs.has(tab.id);
  return (
    <div className="policy-tab-body">
      {tab.kind === "json" ? null : (
        <Button
          size="sm"
          variant="ghost"
          data-testid="tab-json-toggle"
          onClick={() => {
            const next = new Set(jsonTabs);
            if (json) next.delete(tab.id);
            else next.add(tab.id);
            setJsonTabs(next);
          }}
        >
          {json ? t("backToForm") : t("editAsJson")}
        </Button>
      )}
      {content(tab)}
    </div>
  );
}
