/**
 * The approvals (ui.md §8, control-plane.md §5.4): every approval, newest
 * first, a page at a time — what it would do, where, who asked (and who
 * acted for them: "B (by X)"), when it expires and where it stands; each
 * opens its detail. Read again every
 * 15 seconds.
 */
import { useQuery } from "@tanstack/react-query";
import { Badge } from "../../../kit/components/Badge";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import { ACTIONS, approvalKeys, STATUSES } from "./approvalQueries";
import { APPROVAL_LABELS_TEXT } from "./labelsText";
import { APPROVALS_TEXT } from "./text";
import { OperatorName } from "../../components/OperatorName";

/** Props of {@link ApprovalsScreen}. */
export interface ApprovalsScreenProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function ApprovalsScreen({ scope }: ApprovalsScreenProps) {
  const t = useText(APPROVALS_TEXT);
  const labels = useText(APPROVAL_LABELS_TEXT);
  const { client } = useSecurityClient();
  const position = useUrlCursor(50);
  const page = useQuery({
    queryKey: approvalKeys.list(position.cursor, position.limit),
    refetchInterval: 15_000,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/approvals", {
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
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  return (
    <div
      className="screen"
      data-testid="approvals"
    >
      <PageHeader
        title={t("title")}
        description={t("description")}
      />
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("readFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("title")}
            testId="approvals-table"
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="approvals-empty">
                  <EmptyState
                    title={t("emptyTitle")}
                    description={t("emptyDescription")}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("columnChange")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("columnScope")}
                </th>
                <th scope="col">{t("columnAskedBy")}</th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("columnAsked")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("columnExpires")}
                </th>
                <th scope="col">{t("columnState")}</th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((approval) => {
                const status = STATUSES[approval.status];
                return (
                  <tr
                    key={approval.id}
                    data-testid="approval-row"
                  >
                    <td>
                      <Link
                        to={`/approvals/${encodeURIComponent(approval.id)}?${scopeQuery}`}
                      >
                        {labels(ACTIONS[approval.action])}
                      </Link>
                    </td>
                    <td>{scopeLabel(approval.scope)}</td>
                    <td data-testid="approval-author">
                      <OperatorName
                        id={approval.author}
                        realActor={approval.authorRealActor}
                      />
                    </td>
                    <td>{when(approval.createdAt)}</td>
                    <td>{when(approval.expiresAt)}</td>
                    <td>
                      <Badge tone={status.tone}>{labels(status.label)}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pages")}
          />
        </>
      )}
    </div>
  );
}
