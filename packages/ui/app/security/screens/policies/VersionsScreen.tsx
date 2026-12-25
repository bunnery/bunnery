/**
 * `/policies/versions` (ui.md §3, control-plane.md §3.3): a scope's
 * published versions, newest first, a page at a time (the cursor trail in
 * the URL). Tick any two to compare them (`GET /policies/:scope/diff`), or
 * compare one with the published head. **Roll back to this** (with
 * `policy:publish`) publishes that version's content again as a new
 * version, through U3's publish dialog: a step-up, a typed confirmation
 * for a dangerous change, or an approval; a `409` when someone published
 * since.
 */
import type { ApprovalDto, PublishOutcome } from "../lists/PublishDialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { Checkbox } from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../../kit/components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { scopeLabel, SCOPE_PARAM } from "../../scope/scope";
import { listsKeys } from "../lists/policy";
import { PublishDialog } from "../lists/PublishDialog";
import { POLICY_CHANGES_TEXT } from "./changesText";
import { strongTag } from "./tags";
import { POLICY_VERSIONS_TEXT } from "./versionsText";
import { OperatorName } from "../../components/OperatorName";

/** Props of {@link VersionsScreen}. */
export interface VersionsScreenProps {
  /** The scope. */
  scope: string;
}

/** The differences between two versions. */
function VersionDiff({
  scope,
  from,
  to,
}: {
  scope: string;
  from: string;
  to: string;
}) {
  const { client } = useSecurityClient();
  const t = useText(POLICY_VERSIONS_TEXT);
  const tc = useText(POLICY_CHANGES_TEXT);
  const diff = useQuery({
    queryKey: [...listsKeys.all(scope), "diff", from, to],
    // Two versions never change.
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/policies/:scope/diff", {
          params: { scope },
          query: { from, to },
          signal,
        }),
      ),
  });
  if (diff.isError)
    return (
      <ProblemBanner
        error={diff.error}
        title={t("compareFailed")}
        isApiError={isApiError}
      />
    );
  if (diff.data === undefined) return <Spinner label={t("comparing")} />;
  return diff.data.changes.length === 0 ? (
    <p data-testid="versions-diff-none">{t("same")}</p>
  ) : (
    <ul
      className="policy-changes"
      data-testid="versions-diff"
    >
      {diff.data.changes.map((change) => (
        <li
          key={change.path}
          data-testid="versions-change"
        >
          <code>{change.path}</code>:{" "}
          {change.before === undefined
            ? tc("added", { value: JSON.stringify(change.after) })
            : change.after === undefined
              ? tc("removed", { value: JSON.stringify(change.before) })
              : tc("changed", {
                  before: JSON.stringify(change.before),
                  after: JSON.stringify(change.after),
                })}
        </li>
      ))}
    </ul>
  );
}

/** See the module's description. */
export function VersionsScreen({ scope }: VersionsScreenProps) {
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useText(POLICY_VERSIONS_TEXT);
  const canPublish = useCan("policy:publish");
  const position = useUrlCursor(50);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [rollback, setRollback] = useState<{
    id: string;
    number: number;
  } | null>(null);
  const [approval, setApproval] = useState<ApprovalDto | null>(null);
  const [conflict, setConflict] = useState(false);
  const policy = useQuery({
    queryKey: listsKeys.policy(scope),
    queryFn: ({ signal }) =>
      dataOf(client.get("/policies/:scope", { params: { scope }, signal })),
  });
  const versions = useQuery({
    queryKey: [
      ...listsKeys.all(scope),
      "versions",
      position.cursor ?? "",
      position.limit,
    ],
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/policies/:scope/versions", {
          params: { scope },
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
          },
          signal,
        }),
      ),
  });
  const head = policy.data?.head ?? null;
  const toggle = (id: string, on: boolean) =>
    setPicked((old) =>
      on
        ? [...old.filter((p) => p !== id), id].slice(-2)
        : old.filter((p) => p !== id),
    );
  const onPublished = (outcome: PublishOutcome) => {
    setRollback(null);
    if (outcome.kind === "approval") setApproval(outcome.approval);
    else toast.success(t("rolledBack", { number: outcome.number }));
    void queryClient.invalidateQueries({ queryKey: listsKeys.all(scope) });
  };
  const [first, second] = picked;
  return (
    <div
      className="screen"
      data-testid="versions"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="policy"
            to={`/policies?${SCOPE_PARAM}=${encodeURIComponent(scope)}`}
          >
            {t("editorLink")}
          </Link>,
        ]}
        title={t("title", { scope: scopeLabel(scope) })}
      />
      {conflict ? (
        <div
          className="notice"
          role="alert"
          data-testid="versions-conflict"
        >
          <p>{t("conflict")}</p>
          <Button
            size="sm"
            onClick={() => {
              setConflict(false);
              void queryClient.invalidateQueries({
                queryKey: listsKeys.all(scope),
              });
            }}
          >
            {t("reload")}
          </Button>
        </div>
      ) : null}
      {approval === null ? null : (
        <div
          className="notice"
          role="status"
          data-testid="versions-approval"
        >
          <p>
            {t.rich("approvalOpened", {
              id: approval.id,
              status: approval.status,
              strong: strongTag,
            })}
          </p>
        </div>
      )}
      {versions.isError ? (
        <ErrorView
          error={versions.error}
          title={t("readFailed")}
          onRetry={() => void versions.refetch()}
        />
      ) : (
        <>
          <div data-testid="versions-table">
            <Table label={t("table")}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="visually-hidden">{t("compare")}</span>
                  </th>
                  <th scope="col">{t("version")}</th>
                  <th scope="col">{t("published")}</th>
                  <th scope="col">{t("by")}</th>
                  <th scope="col">{t("message")}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(versions.data?.items ?? []).map((version) => (
                  <tr
                    key={version.id}
                    data-testid="version-row"
                  >
                    <td>
                      <Checkbox
                        label={t("compareVersion", { number: version.number })}
                        data-testid={`version-pick-${version.number}`}
                        checked={picked.includes(version.id)}
                        onChange={(on) => toggle(version.id, on)}
                      />
                    </td>
                    <td>
                      {version.number}
                      {version.id === head?.id ? (
                        <span className="badge"> {t("publishedBadge")}</span>
                      ) : null}
                    </td>
                    <td>{new Date(version.createdAt).toISOString()}</td>
                    <td>
                      {version.createdBy === null ? (
                        "—"
                      ) : (
                        <OperatorName id={version.createdBy} />
                      )}
                    </td>
                    <td>{version.message ?? ""}</td>
                    <td className="row-actions">
                      {head !== null && version.id !== head.id ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`version-vs-head-${version.number}`}
                          onClick={() => setPicked([version.id, head.id])}
                        >
                          {t("compareWithPublished")}
                        </Button>
                      ) : null}
                      {canPublish && head !== null && version.id !== head.id ? (
                        <Button
                          size="sm"
                          data-testid={`version-rollback-${version.number}`}
                          onClick={() =>
                            setRollback({
                              id: version.id,
                              number: version.number,
                            })
                          }
                        >
                          {t("rollBack")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {versions.data !== undefined && versions.data.items.length === 0 ? (
            <p data-testid="versions-empty">{t("empty")}</p>
          ) : null}
          <UrlPager
            position={position}
            page={versions.data}
            label={t("pages")}
          />
        </>
      )}
      {first !== undefined && second !== undefined ? (
        <Card title={t("compared")}>
          <VersionDiff
            scope={scope}
            from={first}
            to={second}
          />
        </Card>
      ) : picked.length === 1 ? (
        <p className="muted">{t("tickOneMore")}</p>
      ) : null}
      <PublishDialog
        open={rollback !== null}
        onClose={() => setRollback(null)}
        scope={scope}
        expectedHead={head?.id ?? null}
        summary={
          rollback === null
            ? ""
            : t("rollbackSummary", { number: rollback.number })
        }
        canEstimate={false}
        onPublished={onPublished}
        onConflict={() => {
          setRollback(null);
          setConflict(true);
        }}
        {...(rollback === null ? {} : { rollbackTo: rollback })}
      />
    </div>
  );
}
