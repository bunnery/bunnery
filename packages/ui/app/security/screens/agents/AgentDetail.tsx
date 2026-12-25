/**
 * One agent (ui.md §8, control-plane.md §7): its key (made, by whom,
 * rotated, revoked), its health and what its last heartbeat said — the
 * bundle and signing key it verified, the bans it holds, its warnings,
 * its IP feeds and the ban reports it dropped. With `agents:write` on its
 * service: **Rotate** (a step-up; the new secret shown once, the old one
 * accepted until the agent first uses the new one, or 24 hours) and
 * **Revoke** (at once). An agent whose key no longer opens (`unreadable`:
 * the store's sealing key changed or was lost) says so, and Rotate replaces
 * its secret with none kept. Laid out on the kit's DetailLayout (layout PR 5c):
 * the facts and the heartbeat in the main column, the actions in the side.
 */
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../../kit/components/ConfirmDialog";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useFormat, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { SecretOnce } from "../../components/SecretOnce";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { useScopeCan } from "../../meta/useScopeCan";
import { Link } from "../../router";
import { useParams } from "../../routing";
import { withStepUp } from "../../stepUp";
import { AGENT_DETAIL_TEXT } from "./agentDetailText";
import { agentKeys, STATUS } from "./agentQueries";
import { AGENT_STATUS_TEXT } from "./statusText";
import { operatorTag } from "../../components/operatorTag";

/** A warning's kind, as code. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link AgentDetail}. */
export interface AgentDetailProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function AgentDetail({ scope }: AgentDetailProps) {
  const t = useText(AGENT_DETAIL_TEXT);
  const tStatus = useText(AGENT_STATUS_TEXT);
  const f = useFormat();
  const { id = "" } = useParams<{ id: string }>();
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState<{
    /** The new secret, shown once. */
    readonly value: string;
    /** Whether it replaced a secret that did not open (none is kept). */
    readonly replacedUnreadable: boolean;
  } | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agent = useQuery({
    queryKey: agentKeys.detail(id),
    refetchInterval: 15_000,
    queryFn: ({ signal }) =>
      dataOf(client.get("/agents/:id", { params: { id }, signal })),
  });
  const can = useScopeCan(
    agent.data === undefined ? undefined : `service:${agent.data.service}`,
  );
  const back = (
    <p>
      <Link to={`/agents?scope=${encodeURIComponent(scope)}`}>{t("back")}</Link>
    </p>
  );
  if (agent.isPending) return <Spinner label={t("loading")} />;
  if (agent.isError) {
    return (
      <div className="screen">
        {back}
        <ErrorView
          headingLevel={1}
          error={agent.error}
          title={t("readFailed")}
          onRetry={() => void agent.refetch()}
        />
      </div>
    );
  }
  const data = agent.data;
  const status = STATUS[data.status];
  const reported = data.reported;
  const canWrite = can("agents:write") && data.revokedAt === null;
  /** Reloads the agent and the list. */
  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: ["agents"] });
  };
  const unreadable = data.status === "unreadable";
  const rotatedAt =
    data.rotatedAt === null ? t("rotatedNever") : when(data.rotatedAt);
  const rotate = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const answer = await withStepUp(() =>
        dataOf(
          client.post("/agents/:id/rotate", {
            params: { id },
            body: { revision: data.revision },
          }),
        ),
      );
      setSecret({ value: answer.secret, replacedUnreadable: unreadable });
      await reload();
    } catch (error) {
      setMessage(
        isApiError(error)
          ? t("rotateFailedReason", { reason: error.detail ?? error.title })
          : t("rotateFailed"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="screen"
      data-testid="agent-detail"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="agents"
            to={`/agents?scope=${encodeURIComponent(scope)}`}
          >
            {t("back")}
          </Link>,
        ]}
        title={data.name}
        badges={<Badge tone={status.tone}>{tStatus(status.label)}</Badge>}
      />
      {secret === null ? null : (
        <SecretOnce
          label={t("secretLabel")}
          secret={secret.value}
          use={
            secret.replacedUnreadable
              ? t("secretUseUnreadable", { id: data.id })
              : t("secretUse", { id: data.id })
          }
          onDone={() => setSecret(null)}
        />
      )}
      {unreadable ? (
        <div
          className="notice"
          role="status"
          data-testid="agent-unreadable"
        >
          <p>{canWrite ? t("unreadableCanWrite") : t("unreadableCannot")}</p>
        </div>
      ) : null}
      <DetailLayout
        {...(!canWrite && message === null
          ? {}
          : {
              side: (
                <>
                  {canWrite ? (
                    <Card title={t("actions")}>
                      <div className="ban-actions">
                        <Button
                          size="sm"
                          data-testid="agent-rotate"
                          disabled={busy}
                          onClick={() => void rotate()}
                        >
                          {t("rotate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          data-testid="agent-revoke"
                          disabled={busy}
                          onClick={() => setRevoking(true)}
                        >
                          {t("revoke")}
                        </Button>
                      </div>
                    </Card>
                  ) : null}
                  {message === null ? null : <p role="alert">{message}</p>}
                </>
              ),
            })}
      >
        <Card title={t("facts")}>
          <dl
            className="kv kv-grid"
            data-testid="agent-facts"
          >
            <dt>{t("id")}</dt>
            <dd>
              <code>{data.id}</code>
            </dd>
            <dt>{t("service")}</dt>
            <dd>{data.service}</dd>
            <dt>{t("keyMade")}</dt>
            <dd>
              {t.rich("madeBy", {
                at: when(data.createdAt),
                by: operatorTag(data.createdBy),
              })}
            </dd>
            <dt>{t("rotated")}</dt>
            <dd>
              {data.previousAcceptedUntil === null
                ? rotatedAt
                : t("rotatedPrevious", {
                    rotated: rotatedAt,
                    until: when(data.previousAcceptedUntil),
                  })}
            </dd>
            {data.revokedAt === null ? null : (
              <>
                <dt>{t("revoked")}</dt>
                <dd>{when(data.revokedAt)}</dd>
              </>
            )}
            <dt>{t("lastSeen")}</dt>
            <dd>{when(data.lastSeen)}</dd>
          </dl>
        </Card>
        {reported === null ? (
          <Card title={t("reported")}>
            <p data-testid="agent-unreported">{t("noHeartbeat")}</p>
          </Card>
        ) : (
          <div data-testid="agent-health">
            <Card title={t("reported")}>
              <dl className="kv kv-grid">
                <dt>{t("agentVersion")}</dt>
                <dd>{reported.agentVersion}</dd>
                <dt>{t("bundle")}</dt>
                <dd>
                  {reported.bundleVersion === null
                    ? t("bundleNone", {
                        expired: String(reported.bundleExpired),
                      })
                    : t("bundleVerified", {
                        version: reported.bundleVersion,
                        key: reported.bundleKeyId ?? "?",
                        expired: String(reported.bundleExpired),
                      })}
                </dd>
                <dt>{t("bans")}</dt>
                <dd>
                  {t("bansHeld", {
                    count: reported.banCount,
                    seq: reported.banSeq,
                  })}
                </dd>
                <dt>{t("signatures")}</dt>
                <dd>
                  {reported.health === "ok"
                    ? t("signaturesOk")
                    : t("signaturesFailing")}
                </dd>
                {reported.lastError === undefined ? null : (
                  <>
                    <dt>{t("lastError")}</dt>
                    <dd>{reported.lastError}</dd>
                  </>
                )}
                <dt>{t("bansDropped")}</dt>
                <dd data-testid="agent-bans-dropped">
                  {reported.bansDropped === undefined
                    ? t("bansDroppedUnknown")
                    : reported.bansDropped === 0
                      ? t("bansDroppedNone")
                      : t("bansDroppedSome", { count: reported.bansDropped })}
                </dd>
              </dl>
              <h3>{t("warnings")}</h3>
              {(reported.warnings ?? []).length === 0 ? (
                <p data-testid="agent-warnings-none">{t("warningsNone")}</p>
              ) : (
                <ul
                  className="health-list"
                  data-testid="agent-warnings"
                >
                  {(reported.warnings ?? []).map((warning) => (
                    <li key={warning.kind}>
                      {warning.share === undefined
                        ? t.rich("warning", {
                            kind: warning.kind,
                            since: when(warning.since),
                            code: codeTag,
                          })
                        : t.rich("warningShare", {
                            kind: warning.kind,
                            since: when(warning.since),
                            share: warning.share,
                            code: codeTag,
                          })}
                    </li>
                  ))}
                </ul>
              )}
              <h3>{t("feeds")}</h3>
              {(reported.intel?.feeds ?? []).length === 0 ? (
                <p data-testid="agent-feeds-none">{t("feedsNone")}</p>
              ) : (
                <Table
                  label={t("feeds")}
                  testId="agent-feeds"
                >
                  <thead>
                    <tr>
                      <th scope="col">{t("colFeed")}</th>
                      <th scope="col">{t("colEntries")}</th>
                      <th scope="col">{t("colRefreshed")}</th>
                      <th scope="col">{t("colTried")}</th>
                      <th scope="col">{t("colFailure")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(reported.intel?.feeds ?? []).map((feed) => (
                      <tr key={feed.id}>
                        <td>{feed.id}</td>
                        <td>{f.number(feed.size)}</td>
                        <td>{when(feed.refreshedAt)}</td>
                        <td>{when(feed.attemptedAt)}</td>
                        <td>{feed.error ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>
        )}
      </DetailLayout>
      {canWrite ? (
        <ConfirmDialog
          open={revoking}
          onClose={() => setRevoking(false)}
          isApiError={isApiError}
          variant="danger"
          title={t("revokeTitle", { id: data.id })}
          confirmLabel={t("revokeConfirm")}
          pendingLabel={t("revoking")}
          onConfirm={async () => {
            await dataOf(
              client.post("/agents/:id/revoke", {
                params: { id },
                body: { revision: data.revision },
              }),
            );
            await reload();
          }}
        >
          <p>{t("revokeBody")}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
