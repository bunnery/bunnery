import type { ChildDto, JobDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { getJobChildren, jobKeys, jobScreenPath } from "../../api/jobs";
import { Badge } from "../../../kit/components/Badge";
import { Card } from "../../../kit/components/Card";
import { JsonView } from "../../../kit/components/JsonView";
import { ProblemBanner } from "../../components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { StateBadge } from "../../components/StateBadge";
import { Table } from "../../../kit/components/Table";
import { useFormat, useText } from "../../../kit/i18n";
import { useApiClient } from "../../context";
import { Link } from "../../router";
import { ErrorDetails } from "./ErrorDetails";
import { jobRefetchInterval } from "./polling";
import { JOB_FLOW_TEXT } from "./text";

/** A link to another job's screen, showing `queue / id`. */
function JobRefLink({ queue, id }: { queue: string; id: string }) {
  return (
    <Link
      to={jobScreenPath(queue, id)}
      className="job-ref"
    >
      <span className="muted">{queue}</span> / <code>{id}</code>
    </Link>
  );
}

/** A child's outcome: its recorded value, its ignored failure, or nothing yet. */
function ChildOutcome({ child }: { child: ChildDto }) {
  const t = useText(JOB_FLOW_TEXT);
  if (child.failure) {
    return (
      <ErrorDetails
        error={child.failure}
        label={t("failureOf", { id: child.id })}
      />
    );
  }
  if (child.value !== undefined) {
    return (
      <JsonView
        value={child.value}
        label={t("valueOf", { id: child.id })}
        expandDepth={1}
      />
    );
  }
  return <span className="muted">—</span>;
}

/** The children table, from `GET …/children`. */
function FlowChildren({ job }: { job: JobDto }) {
  const t = useText(JOB_FLOW_TEXT);
  const api = useApiClient();
  const children = useQuery({
    queryKey: jobKeys.children(job.queue, job.id),
    queryFn: ({ signal }) => getJobChildren(api, job.queue, job.id, signal),
    refetchInterval: jobRefetchInterval(job.state),
  });
  if (children.isPending) {
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  if (children.isError) {
    return (
      <ProblemBanner
        error={children.error}
        title={t("loadFailed")}
        onRetry={() => void children.refetch()}
      />
    );
  }
  const data = children.data;
  return (
    <>
      <Table label={t("children")}>
        <thead>
          <tr>
            <th scope="col">{t("child")}</th>
            <th scope="col">{t("state")}</th>
            <th scope="col">{t("outcome")}</th>
          </tr>
        </thead>
        <tbody>
          {data.children.map((child) => (
            <tr
              key={`${child.queue}:${child.id}`}
              data-testid={`flow-child-${child.queue}:${child.id}`}
            >
              <th scope="row">
                <JobRefLink
                  queue={child.queue}
                  id={child.id}
                />
              </th>
              <td>
                {child.job ? (
                  <StateBadge state={child.job.state} />
                ) : (
                  <Badge
                    tone="warning"
                    title={t("unreachableHint")}
                  >
                    {t("unreachable")}
                  </Badge>
                )}
              </td>
              <td>
                <ChildOutcome child={child} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {data.truncated && (
        <p
          className="notice"
          role="note"
          data-testid="flow-truncated"
        >
          {t("truncated", { count: data.children.length })}
        </p>
      )}
    </>
  );
}

/** A job's place in a flow: its parent, pending count and children. */
export function JobFlow({ job }: { job: JobDto }) {
  const t = useText(JOB_FLOW_TEXT);
  const f = useFormat();
  const flow = job.flow;
  if (!flow) {
    return null;
  }
  return (
    <Card title={t("title")}>
      <dl className="kv kv-grid job-flow-summary">
        <div className="kv-row">
          <dt className="kv-label">{t("parent")}</dt>
          <dd className="kv-value">
            {flow.parent ? (
              <JobRefLink
                queue={flow.parent.queue}
                id={flow.parent.id}
              />
            ) : (
              <span className="muted">{t("root")}</span>
            )}
          </dd>
        </div>
        <div className="kv-row">
          <dt className="kv-label">{t("pending")}</dt>
          <dd className="kv-value">
            {f.number(flow.pending, { maximumFractionDigits: 0 })}
          </dd>
        </div>
      </dl>
      {flow.children.length > 0 ? (
        <FlowChildren job={job} />
      ) : (
        <p className="muted">{t("noChildren")}</p>
      )}
    </Card>
  );
}
