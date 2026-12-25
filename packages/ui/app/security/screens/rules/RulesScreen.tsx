/**
 * The request rules of a scope (ui.md §4.3): its own (the draft's, else
 * the published version's), each with its mode, action, weight, its hits
 * and dry-run would-blocks in the last 24 hours and how the draft changes
 * it; the rules it inherits, with the scope each came from and whether it
 * is locked; and the managed probe set as it applies here, which ships
 * with @bunnery/security's release. Changes go through the scope's draft
 * (U3's pieces): **New rule** and **Edit** open the editor, **Remove**
 * saves the draft without the rule, **Publish** and **Discard** act on the
 * draft. **Test a request** runs one through the effective policy. Laid
 * out on the kit's grid (layout PR 5d): the scope's rules (8 of 12) beside
 * the managed probe set (4), the inherited rules under them.
 */
import type { ReactNode } from "react";
import type { Text } from "../../../kit/i18n";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../../kit/components/ConfirmDialog";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useToast } from "../../../kit/components/toast";
import { useFormat, useText } from "../../../kit/i18n";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useCan, useMeta } from "../../meta/hooks";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import type { ApprovalDto, PublishOutcome } from "../lists/PublishDialog";
import { PublishDialog } from "../lists/PublishDialog";
import { isConflict, useDiscardDraft, useSaveDraft } from "../lists/policy";
import type { RuleJson } from "./ruleModel";
import { removeRule } from "./ruleModel";
import { useRuleHits, useRulesPolicy } from "./rulesPolicy";
import { RULES_TEXT } from "./text";

/** Props of {@link RulesScreen}. */
export interface RulesScreenProps {
  /** The scope on screen. */
  scope: string;
}

/** What a hit does when a rule names no action (an API value, shown as it is). */
const DEFAULT_ACTION = "block";

/** A mode's badge. */
function Mode({ mode }: { mode: unknown }) {
  const t = useText(RULES_TEXT);
  if (mode === "dryRun") return <Badge tone="warning">{t("modeDryRun")}</Badge>;
  if (mode === "off") return <Badge tone="neutral">{t("modeOff")}</Badge>;
  return <Badge tone="success">{t("modeEnforce")}</Badge>;
}

/** The formatters of the locale shown. */
type Formats = ReturnType<typeof useFormat>;

/** A count, or a dash. */
function count(f: Formats, n: number | undefined): string {
  return n === undefined || n === 0 ? "—" : f.number(n);
}

/** A message's `<code>`. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** A message's link to `to`. */
function linkTag(to: string) {
  return (children: ReactNode) => <Link to={to}>{children}</Link>;
}

/** The managed probe set's settings, for people. */
function managedText(
  managed: unknown,
  t: Text<typeof RULES_TEXT.messages>,
): string {
  if (managed === false) return t("managedOff");
  const settings =
    typeof managed === "object" && managed !== null
      ? (managed as { mode?: unknown; exclude?: unknown; weight?: unknown })
      : {};
  const exclude = Array.isArray(settings.exclude)
    ? settings.exclude.map(String)
    : [];
  return t("managed", {
    mode: settings.mode === "enforce" ? "enforce" : "dryRun",
    excludedCount: exclude.length,
    excluded: exclude.join(", "),
    hasWeight: typeof settings.weight === "number" ? "yes" : "no",
    weight: typeof settings.weight === "number" ? settings.weight : 0,
  });
}

/** See the module's description. */
export function RulesScreen({ scope }: RulesScreenProps) {
  const meta = useMeta();
  const canDraft = useCan("policy:draft");
  const canPublish = useCan("policy:publish");
  const canTest = useCan("rules:test");
  const canAnalytics = useCan("analytics:read");
  const t = useText(RULES_TEXT);
  const f = useFormat();
  const toast = useToast();
  const data = useRulesPolicy(scope, true);
  const hits = useRuleHits(scope, canAnalytics);
  const save = useSaveDraft(scope);
  const discard = useDiscardDraft(scope);
  const [removing, setRemoving] = useState<RuleJson | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  if (data.pending) return <Spinner label={t("loading")} />;
  if (data.error !== null && data.error !== undefined) {
    return (
      <div className="screen">
        <ErrorView
          headingLevel={1}
          error={data.error}
          title={t("loadFailed")}
          onRetry={() => void data.reload()}
        />
      </div>
    );
  }
  const draft = data.policy?.draft ?? null;
  const head = data.policy?.head ?? null;
  const headById = new Map(data.headRules.map((rule) => [rule.id, rule]));
  const ownIds = new Set(data.own.map((rule) => rule.id));
  const removedInDraft =
    draft === null ? [] : data.headRules.filter((rule) => !ownIds.has(rule.id));
  const stateOf = (rule: RuleJson): string | null => {
    if (draft === null) return null;
    const published = headById.get(rule.id);
    if (published === undefined) return t("addedInDraft");
    return JSON.stringify(published) === JSON.stringify(rule)
      ? null
      : t("changedInDraft");
  };
  const hitsOf = (id: unknown) => hits.data?.get(`rule:${String(id)}`);
  const onPublished = (outcome: PublishOutcome) => {
    setPublishOpen(false);
    if (outcome.kind === "approval") setApproval(outcome.approval);
    else toast.success(t("published", { number: outcome.number }));
    void data.reload();
  };
  const confirmRemove = async () => {
    if (removing === null) return;
    setProblem(null);
    try {
      await save(
        removeRule(data.base, String(removing.id)),
        draft?.revision ?? null,
      );
      toast.success(t("removed", { id: String(removing.id) }));
    } catch (error) {
      setProblem(
        isConflict(error)
          ? t("removeConflict")
          : isApiError(error)
            ? (error.detail ?? error.title)
            : t("notRemoved"),
      );
      void data.reload();
    }
  };
  return (
    <div
      className="screen"
      data-testid="rules"
    >
      <PageHeader
        title={t("title", { scope: scopeLabel(scope) })}
        actions={
          canTest || canDraft ? (
            <>
              {canTest ? (
                <Link
                  className="btn btn-secondary btn-sm"
                  to={`/rules/test?${scopeQuery}`}
                  data-testid="rules-test-link"
                >
                  {t("testRequest")}
                </Link>
              ) : null}
              {canDraft ? (
                <Link
                  className="btn btn-primary btn-sm"
                  to={`/rules/new?${scopeQuery}`}
                  data-testid="new-rule"
                >
                  {t("newRule")}
                </Link>
              ) : null}
            </>
          ) : undefined
        }
      />
      {draft === null ? null : (
        <div
          className="notice"
          data-testid="rules-draft"
        >
          <p>
            {t("draftOpen", {
              count: removedInDraft.length,
              removed: removedInDraft.map((rule) => String(rule.id)).join(", "),
            })}
          </p>
          {canPublish ? (
            <Button
              size="sm"
              variant="primary"
              data-testid="rules-publish"
              onClick={() => setPublishOpen(true)}
            >
              {t("publish")}
            </Button>
          ) : null}
          {canDraft ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid="rules-discard"
              onClick={() => setDiscardOpen(true)}
            >
              {t("discard")}
            </Button>
          ) : null}
        </div>
      )}
      {approval === null ? null : (
        <p
          role="status"
          data-testid="rules-approval"
        >
          {t.rich("approvalOpened", {
            link: linkTag(
              `/approvals/${encodeURIComponent(approval.id)}?${scopeQuery}`,
            ),
          })}
        </p>
      )}
      {problem === null ? null : <p role="alert">{problem}</p>}
      <div className="grid-12">
        <div className="span-8">
          <Card title={t("own")}>
            {data.own.length === 0 ? (
              <div data-testid="rules-own-empty">
                <EmptyState
                  title={t("ownEmpty")}
                  description={t("ownEmptyHint")}
                />
              </div>
            ) : (
              <Table
                label={t("own")}
                testId="rules-own"
              >
                <thead>
                  <tr>
                    <th scope="col">{t("columnRule")}</th>
                    <th scope="col">{t("columnMode")}</th>
                    <th scope="col">{t("columnAction")}</th>
                    <th scope="col">{t("columnHits")}</th>
                    <th scope="col">{t("columnWouldBlock")}</th>
                    <th scope="col">{t("columnDraft")}</th>
                    {canDraft ? <th scope="col">{t("columnChange")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.own.map((rule) => {
                    const id = String(rule.id);
                    const state = stateOf(rule);
                    return (
                      <tr
                        key={id}
                        data-testid="rule-row"
                      >
                        <td>
                          <code>{id}</code>
                          {rule.locked === true ? (
                            <>
                              {" "}
                              <Badge tone="info">{t("lockedBelow")}</Badge>
                            </>
                          ) : null}
                        </td>
                        <td>
                          <Mode mode={rule.mode} />
                        </td>
                        <td>
                          {typeof rule.action === "string"
                            ? rule.action
                            : DEFAULT_ACTION}
                        </td>
                        <td>{count(f, hitsOf(id)?.hits)}</td>
                        <td>{count(f, hitsOf(id)?.wouldBlock)}</td>
                        <td>{state ?? "—"}</td>
                        {canDraft ? (
                          <td>
                            <Link
                              to={`/rules/edit/${encodeURIComponent(id)}?${scopeQuery}`}
                              data-testid={`rule-edit-${id}`}
                            >
                              {t("edit")}
                            </Link>{" "}
                            <Button
                              size="sm"
                              variant="ghost"
                              data-testid={`rule-remove-${id}`}
                              onClick={() => setRemoving(rule)}
                            >
                              {t("remove")}
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
        <div className="span-4">
          <Card title={t("managedTitle")}>
            <p data-testid="rules-managed">
              {managedText(data.managed, t)}{" "}
              {t.rich("managedShips", { version: meta.version, code: codeTag })}
            </p>
          </Card>
        </div>
        {data.inherited.length === 0 ? null : (
          <div className="span-12">
            <Card title={t("inherited")}>
              <Table
                label={t("inheritedLabel")}
                testId="rules-inherited"
              >
                <thead>
                  <tr>
                    <th scope="col">{t("columnRule")}</th>
                    <th scope="col">{t("columnFrom")}</th>
                    <th scope="col">{t("columnMode")}</th>
                    <th scope="col">{t("columnAction")}</th>
                    <th scope="col">{t("columnHits")}</th>
                    <th scope="col">{t("columnWouldBlock")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.inherited.map(({ rule, origin, locked }) => {
                    const id = String(rule.id);
                    return (
                      <tr
                        key={id}
                        data-testid="rule-inherited-row"
                      >
                        <td>
                          <code>{id}</code>
                          {locked ? (
                            <>
                              {" "}
                              <Badge tone="info">{t("locked")}</Badge>
                            </>
                          ) : null}
                        </td>
                        <td>{scopeLabel(origin)}</td>
                        <td>
                          <Mode mode={rule.mode} />
                        </td>
                        <td>
                          {typeof rule.action === "string"
                            ? rule.action
                            : DEFAULT_ACTION}
                        </td>
                        <td>{count(f, hitsOf(id)?.hits)}</td>
                        <td>{count(f, hitsOf(id)?.wouldBlock)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </Card>
          </div>
        )}
      </div>
      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        scope={scope}
        expectedHead={head?.id ?? null}
        summary={t("publishSummary")}
        canEstimate={canTest}
        onPublished={onPublished}
        onConflict={() => {
          setPublishOpen(false);
          setProblem(t("publishConflict"));
          void data.reload();
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        isApiError={isApiError}
        variant="danger"
        title={t("removeTitle", { id: String(removing?.id ?? "") })}
        description={t("removeDescription")}
        confirmLabel={t("remove")}
        pendingLabel={t("removing")}
        onConfirm={confirmRemove}
      />
      <ConfirmDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        isApiError={isApiError}
        variant="danger"
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discardConfirm")}
        onConfirm={async () => {
          if (draft !== null) await discard(draft.revision);
          toast.success(t("discarded"));
        }}
      />
    </div>
  );
}
