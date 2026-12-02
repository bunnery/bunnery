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
import { dataOf } from "../../api/client";
import type { ChangeRow } from "../../components/ChangesTable";
import { ChangesTable } from "../../components/ChangesTable";
import { actorLabel, realActorOf } from "../../components/actor";
import { ErrorView } from "../../components/ErrorView";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { auditKeys, phaseOf } from "./auditQueries";

/** Props of {@link AuditEntry}. */
export interface AuditEntryProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** Whether `value` is a diff's list of changes. */
function isChanges(value: unknown): value is ChangeRow[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as { path?: unknown }).path === "string",
    )
  );
}

/** See the module's description. */
export function AuditEntry({ scope }: AuditEntryProps) {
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
      <Link to={`/audit?scope=${encodeURIComponent(scope)}`}>Audit</Link>
    </p>
  );
  if (!Number.isSafeInteger(n)) {
    return (
      <div className="screen">
        {back}
        <p role="alert">There is no audit entry “{raw}”.</p>
      </div>
    );
  }
  if (entry.isError) {
    return (
      <div className="screen">
        {back}
        <ErrorView
          error={entry.error}
          title={`Entry ${n} could not be read`}
          headingLevel={1}
        />
      </div>
    );
  }
  if (entry.data === undefined) return <Spinner label="Loading the entry" />;
  const data = entry.data;
  const { before, after, diff, changes, ...rest } = data.entry as Record<
    string,
    unknown
  >;
  const listed = isChanges(diff) ? diff : isChanges(changes) ? changes : null;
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
            Audit
          </Link>,
        ]}
        title={`Entry ${data.n}: ${data.action}`}
      />
      <DetailLayout>
        <Card title="Facts">
          <dl
            className="kv kv-grid"
            data-testid="audit-entry-facts"
          >
            <dt>When</dt>
            <dd>{when(data.at)}</dd>
            <dt>Actor</dt>
            <dd data-testid="audit-entry-actor">
              {actorLabel(data.actor, realActorOf(data.entry))}
            </dd>
            <dt>Scope</dt>
            <dd>{scopeLabel(data.scope)}</dd>
            <dt>Phase</dt>
            <dd>{phaseOf(data)}</dd>
            <dt>Hash</dt>
            <dd>
              <code>{data.hash}</code>
            </dd>
            <dt>Previous hash</dt>
            <dd>
              <code>{data.prevHash}</code>
            </dd>
          </dl>
        </Card>
        {listed === null ? null : (
          <Card title="Changes">
            <ChangesTable
              changes={listed}
              testId="audit-entry-diff"
            />
          </Card>
        )}
        {before === undefined && after === undefined ? null : (
          <div data-testid="audit-entry-before-after">
            <Card title="Before and after">
              <div className="audit-before-after">
                <JsonView
                  value={before ?? null}
                  label="Before"
                  expandDepth={2}
                />
                <JsonView
                  value={after ?? null}
                  label="After"
                  expandDepth={2}
                />
              </div>
            </Card>
          </div>
        )}
        <Card title="The entry as hashed">
          <JsonView
            value={rest}
            label="Entry"
            expandDepth={1}
            copyable
          />
        </Card>
      </DetailLayout>
    </div>
  );
}
