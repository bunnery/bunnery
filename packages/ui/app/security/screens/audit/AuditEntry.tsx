/**
 * One audit entry (ui.md §8): who (and who acted for them, "B (by X)"),
 * what, where and when, its place in the
 * chain (its hash and the one before), its reconciled status, and what it
 * changed: the state before and after side by side, or the diff it holds,
 * then the rest of the entry as it was hashed. Each part is a card on the
 * kit's DetailLayout (layout PR 5c), in one column: an entry has no actions.
 */
import { useQuery } from "@tanstack/react-query";
import { Card } from "../../../kit/components/Card";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { JsonView } from "../../../kit/components/JsonView";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import type { ChangeRow } from "../../components/ChangesTable";
import { ChangesTable } from "../../components/ChangesTable";
import { realActorOf } from "../../components/actor";
import { ErrorView } from "../../components/ErrorView";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { auditKeys, phaseOf } from "./auditQueries";
import { AUDIT_ENTRY_TEXT } from "./entryText";
import { OperatorName } from "../../components/OperatorName";
import { actorKindOf } from "../../components/operatorNames";
import type { JsonValue } from "@bunnery/contract";
import { objectOf } from "../../json";

/** Props of {@link AuditEntry}. */
export interface AuditEntryProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** Whether `value` is a diff's list of changes. */
function changesOf(value: JsonValue | undefined): ChangeRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ChangeRow[] = [];
  for (const item of value) {
    const row = objectOf(item);
    if (row === undefined || typeof row.path !== "string") return null;
    rows.push({
      path: row.path,
      ...(row.before === undefined ? {} : { before: row.before }),
      ...(row.after === undefined ? {} : { after: row.after }),
    });
  }
  return rows;
}

/** See the module's description. */
export function AuditEntry({ scope }: AuditEntryProps) {
  const t = useText(AUDIT_ENTRY_TEXT);
  const { n: raw = "" } = useParams<{ n: string }>();
  const n = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  const { client } = useSecurityClient();
  const entry = useQuery({
    queryKey: auditKeys.entry(n),
    enabled: Number.isSafeInteger(n),
    // An entry never changes once appended.
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }) =>
      dataOf(client.get("/audit/:n", { params: { n }, signal })),
  });
  const back = (
    <p>
      <Link to={`/audit?scope=${encodeURIComponent(scope)}`}>{t("audit")}</Link>
    </p>
  );
  if (!Number.isSafeInteger(n)) {
    return (
      <div className="screen">
        {back}
        <p role="alert">{t("noEntry", { n: raw })}</p>
      </div>
    );
  }
  if (entry.isError) {
    return (
      <div className="screen">
        {back}
        <ErrorView
          error={entry.error}
          title={t("readFailed", { n })}
          headingLevel={1}
        />
      </div>
    );
  }
  if (entry.data === undefined) return <Spinner label={t("loading")} />;
  const data = entry.data;
  const { before, after, diff, changes, ...rest } = data.entry;
  const listed = changesOf(diff) ?? changesOf(changes);
  return (
    <div
      className="screen"
      data-testid="audit-entry"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="audit"
            to={`/audit?scope=${encodeURIComponent(scope)}`}
          >
            {t("audit")}
          </Link>,
        ]}
        title={t("title", { n: data.n, action: data.action })}
      />
      <DetailLayout>
        <Card title={t("facts")}>
          <dl
            className="kv kv-grid"
            data-testid="audit-entry-facts"
          >
            <dt>{t("when")}</dt>
            <dd>{when(data.at)}</dd>
            <dt>{t("actor")}</dt>
            <dd data-testid="audit-entry-actor">
              <OperatorName
                id={data.actor}
                realActor={realActorOf(data.entry)}
                lookup={actorKindOf(data.entry) === "operator"}
              />
            </dd>
            <dt>{t("scope")}</dt>
            <dd>{scopeLabel(data.scope)}</dd>
            <dt>{t("phase")}</dt>
            <dd>{phaseOf(data)}</dd>
            <dt>{t("hash")}</dt>
            <dd>
              <code>{data.hash}</code>
            </dd>
            <dt>{t("previousHash")}</dt>
            <dd>
              <code>{data.prevHash}</code>
            </dd>
          </dl>
        </Card>
        {listed === null ? null : (
          <Card title={t("changes")}>
            <ChangesTable
              changes={listed}
              testId="audit-entry-diff"
            />
          </Card>
        )}
        {before === undefined && after === undefined ? null : (
          <div data-testid="audit-entry-before-after">
            <Card title={t("beforeAfter")}>
              <div className="audit-before-after">
                <JsonView
                  value={before ?? null}
                  label={t("before")}
                  expandDepth={2}
                />
                <JsonView
                  value={after ?? null}
                  label={t("after")}
                  expandDepth={2}
                />
              </div>
            </Card>
          </div>
        )}
        <Card title={t("asHashed")}>
          <JsonView
            value={rest}
            label={t("entry")}
            expandDepth={1}
            copyable
          />
        </Card>
      </DetailLayout>
    </div>
  );
}
