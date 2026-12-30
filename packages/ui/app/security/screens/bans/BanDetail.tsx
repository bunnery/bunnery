/**
 * One ban (ui.md §4.2): its subject (with country and ASN), state and
 * writes; its history (the audit entries on it); the subject's events that
 * led to it (a link into the events list) and its hits since; its bans in
 * other scopes; and, with `bans:write` on its scope, extend, make
 * permanent, widen to the /24 or /64, and lift. The escalation ladder's
 * step shows once agents report their engines' bans. Laid out on the kit's
 * DetailLayout (layout PR 5c): the facts, the history ("No changes yet"
 * when there is none) and what led to it as a table in the main column;
 * the actions and the other scopes' bans in the side column.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Spinner } from "../../../kit/components/Spinner";
import { Table } from "../../../kit/components/Table";
import { useFormat, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { queryKeys } from "../../api/keys";
import { ErrorView } from "../../components/ErrorView";
import { Subject } from "../../components/Subject";
import { useSecurityClient } from "../../context";
import { canPerform } from "../../meta/hooks";
import { Link } from "../../router";
import { useNavigate, useParams } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { BAN_DETAIL_TEXT } from "./banDetailText";
import { banKeys, when } from "./banQueries";
import { actionText } from "../../actionText";
import { operatorTag } from "../../components/operatorTag";
import { oneOf } from "../../json";

/** Props of {@link BanDetail}. */
export interface BanDetailProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** The ways to extend a ban. */
const EXTENSIONS = ["24h", "7d", "30d", "90d"] as const;

/** Each extension's label: its message's key. */
const EXTENSION_KEYS = {
  "24h": "extend24h",
  "7d": "extend7d",
  "30d": "extend30d",
  "90d": "extend90d",
} as const satisfies Record<
  (typeof EXTENSIONS)[number],
  keyof typeof BAN_DETAIL_TEXT.messages
>;

/** See the module's description. */
export function BanDetail({ scope }: BanDetailProps) {
  const t = useText(BAN_DETAIL_TEXT);
  const f = useFormat();
  const { id = "" } = useParams<{ id: string }>();
  const { client } = useSecurityClient();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [extension, setExtension] = useState<(typeof EXTENSIONS)[number]>("7d");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: banKeys.detail(id),
    queryFn: ({ signal }) =>
      dataOf(client.get("/bans/:id", { params: { id }, signal })),
  });
  const banScope = detail.data?.ban.scope;
  const permissions = useQuery({
    queryKey: queryKeys.permissions(banScope ?? "global"),
    enabled: banScope !== undefined,
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/meta/permissions", {
          query: { scope: banScope ?? "global" },
          signal,
        }),
      ),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  if (detail.isPending)
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  if (detail.isError) {
    return (
      <div className="screen">
        <ErrorView
          headingLevel={1}
          error={detail.error}
          title={t("readError")}
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }
  const {
    ban,
    history,
    historyTruncated,
    events,
    hitsSince,
    hitsSinceCapped,
    otherBans,
    ladderStep,
  } = detail.data;
  const canWrite =
    permissions.data !== undefined &&
    canPerform(permissions.data, "bans:write");
  /** Runs an action, then reloads the detail and the lists. */
  const act = async <TResult,>(run: () => Promise<TResult>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await run();
      setMessage(done);
      await queryClient.invalidateQueries({ queryKey: banKeys.detail(id) });
      await queryClient.invalidateQueries({ queryKey: ["bansList"] });
    } catch (failure) {
      setMessage(
        isApiError(failure)
          ? (failure.detail ?? failure.title)
          : t("actionFailed"),
      );
    } finally {
      setBusy(false);
    }
  };
  const eventsLink =
    ban.subject.type === "ip"
      ? `/events?${scopeQuery}&ip=${encodeURIComponent(ban.subject.value)}&to=${ban.createdAt}`
      : ban.subject.type === "user" || ban.subject.type === "apiKey"
        ? `/events?${scopeQuery}&${ban.subject.type}=${encodeURIComponent(ban.subject.value)}&to=${ban.createdAt}`
        : undefined;
  return (
    <div
      className="screen"
      data-testid="ban-detail"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="bans"
            to={`/bans?${scopeQuery}`}
          >
            {t("bans")}
          </Link>,
        ]}
        title={
          <Subject
            kind={ban.subject.type}
            value={ban.subject.value}
            {...(ban.country === undefined ? {} : { country: ban.country })}
            {...(ban.asn === undefined ? {} : { asn: ban.asn })}
          />
        }
        badges={
          <Badge tone={ban.active ? "danger" : "neutral"}>
            {ban.active
              ? t("inForce")
              : ban.liftedAt === null
                ? t("expired")
                : t("lifted")}
          </Badge>
        }
      />
      <DetailLayout
        {...(message === null &&
        !(canWrite && ban.active) &&
        otherBans.length === 0
          ? {}
          : {
              side: (
                <>
                  {message === null ? null : (
                    <p
                      role="status"
                      data-testid="ban-message"
                    >
                      {message}
                    </p>
                  )}
                  {canWrite && ban.active ? (
                    <Card title={t("actions")}>
                      <div
                        className="ban-actions"
                        data-testid="ban-actions"
                      >
                        <label>
                          {t("extendTo")}{" "}
                          <select
                            data-always-set
                            className="input"
                            value={extension}
                            data-testid="ban-extension"
                            onChange={(e) => {
                              const next = oneOf(EXTENSIONS, e.target.value);
                              if (next !== undefined) setExtension(next);
                            }}
                          >
                            {EXTENSIONS.map((option) => (
                              <option
                                key={option}
                                value={option}
                              >
                                {t(EXTENSION_KEYS[option])}
                              </option>
                            ))}
                          </select>
                        </label>{" "}
                        <Button
                          size="sm"
                          disabled={busy}
                          data-testid="ban-extend"
                          onClick={() =>
                            void act(
                              () =>
                                dataOf(
                                  client.post("/bans/:id/extend", {
                                    params: { id },
                                    body: { duration: extension },
                                  }),
                                ),
                              t("extended"),
                            )
                          }
                        >
                          {t("extend")}
                        </Button>{" "}
                        {ban.expiresAt === null ? null : (
                          <Button
                            size="sm"
                            disabled={busy}
                            data-testid="ban-permanent"
                            onClick={() =>
                              void act(
                                () =>
                                  dataOf(
                                    client.post("/bans/:id/extend", {
                                      params: { id },
                                      body: { duration: null },
                                    }),
                                  ),
                                t("madePermanent"),
                              )
                            }
                          >
                            {t("makePermanent")}
                          </Button>
                        )}{" "}
                        {ban.subject.type === "ip" ? (
                          <Button
                            size="sm"
                            disabled={busy}
                            data-testid="ban-widen"
                            onClick={() =>
                              void act(async () => {
                                const range = await dataOf(
                                  client.post("/bans/:id/widen", {
                                    params: { id },
                                  }),
                                );
                                navigate(
                                  `/bans/${encodeURIComponent(range.id)}?${scopeQuery}`,
                                );
                              }, t("widened"))
                            }
                          >
                            {t("widen", {
                              prefix: ban.subject.value.includes(":")
                                ? "/64"
                                : "/24",
                            })}
                          </Button>
                        ) : null}{" "}
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          data-testid="ban-lift"
                          onClick={() =>
                            void act(
                              () =>
                                dataOf(
                                  client.post("/bans/:id/lift", {
                                    params: { id },
                                  }),
                                ),
                              t("liftedDone"),
                            )
                          }
                        >
                          {t("lift")}
                        </Button>
                      </div>
                    </Card>
                  ) : null}
                  {otherBans.length === 0 ? null : (
                    <Card title={t("otherScopes")}>
                      <ul data-testid="ban-others">
                        {otherBans.map((other) => (
                          <li key={other.id}>
                            <Link
                              to={`/bans/${encodeURIComponent(other.id)}?${scopeQuery}`}
                            >
                              {t(
                                other.active ? "otherActive" : "otherInactive",
                                {
                                  scope: scopeLabel(other.scope),
                                },
                              )}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  )}
                </>
              ),
            })}
      >
        <Card title={t("facts")}>
          <dl
            className="kv kv-grid"
            data-testid="ban-facts"
          >
            <dt>{t("scope")}</dt>
            <dd>{scopeLabel(ban.scope)}</dd>
            <dt>{t("state")}</dt>
            <dd data-testid="ban-state">
              {ban.active
                ? t("inForce")
                : ban.liftedAt === null
                  ? t("expired")
                  : t("lifted")}
            </dd>
            <dt>{t("action")}</dt>
            <dd>{actionText(ban.action)}</dd>
            {ban.action !== "captcha" ? null : (
              <>
                <dt>{t("asksOn")}</dt>
                <dd data-testid="ban-asks-on">
                  {ban.profiles === undefined
                    ? t("everyRequest")
                    : t("profileRequests", {
                        profiles: f.list(ban.profiles, "disjunction"),
                        count: ban.profiles.length,
                      })}
                </dd>
              </>
            )}
            <dt>{t("reason")}</dt>
            <dd>{ban.reason}</dd>
            <dt>{t("source")}</dt>
            <dd>
              {ban.rule === undefined
                ? ban.source
                : t("sourceWithRule", { source: ban.source, rule: ban.rule })}
            </dd>
            <dt>{t("started")}</dt>
            <dd>
              {ban.createdBy === undefined
                ? when(ban.createdAt)
                : t.rich("atBy", {
                    at: when(ban.createdAt),
                    actor: operatorTag(ban.createdBy),
                  })}
            </dd>
            <dt>{t("ends")}</dt>
            <dd data-testid="ban-ends">
              {ban.expiresAt === null ? t("permanent") : when(ban.expiresAt)}
            </dd>
            {ban.liftedAt === null ? null : (
              <>
                <dt>{t("liftedAt")}</dt>
                <dd>
                  {ban.liftedBy === undefined
                    ? when(ban.liftedAt)
                    : t.rich("atBy", {
                        at: when(ban.liftedAt),
                        actor: operatorTag(ban.liftedBy),
                      })}
                </dd>
              </>
            )}
            <dt>{t("writes")}</dt>
            <dd>{f.number(ban.count)}</dd>
            {ladderStep === undefined ? null : (
              <>
                <dt>{t("ladderStep")}</dt>
                <dd data-testid="ban-ladder">{ladderStep}</dd>
              </>
            )}
            {hitsSince === undefined ? null : (
              <>
                <dt>{t("hitsSince")}</dt>
                <dd data-testid="ban-hits">
                  {hitsSinceCapped === true
                    ? t("hitsCapped", { count: hitsSince })
                    : f.number(hitsSince)}
                </dd>
              </>
            )}
          </dl>
        </Card>
        <Card title={t("history")}>
          {history.length === 0 ? (
            <p
              className="muted"
              data-testid="ban-history"
            >
              {t("noChanges")}
            </p>
          ) : (
            <ol
              className="ban-history"
              data-testid="ban-history"
            >
              {history.map((entry) => (
                <li key={entry.n}>
                  {entry.status === undefined
                    ? t("historyEntry", {
                        at: when(entry.at),
                        action: entry.action,
                        actor: entry.actor,
                      })
                    : t("historyEntryStatus", {
                        at: when(entry.at),
                        action: entry.action,
                        actor: entry.actor,
                        status: entry.status,
                      })}
                </li>
              ))}
            </ol>
          )}
          {historyTruncated ? (
            <p className="muted">{t("historyTruncated")}</p>
          ) : null}
        </Card>
        {events === undefined ? null : (
          <Card
            title={t("ledToIt")}
            {...(eventsLink === undefined
              ? {}
              : {
                  actions: <Link to={eventsLink}>{t("allEvents")}</Link>,
                })}
          >
            <Table
              label={t("ledToIt")}
              testId="ban-events"
              empty={
                events.length === 0 ? (
                  <p
                    className="muted"
                    data-testid="ban-events"
                  >
                    {t("noEvents")}
                  </p>
                ) : undefined
              }
            >
              <thead>
                <tr>
                  <th scope="col">{t("when")}</th>
                  <th scope="col">{t("service")}</th>
                  <th scope="col">{t("action")}</th>
                  <th
                    scope="col"
                    data-priority="2"
                  >
                    {t("route")}
                  </th>
                  <th
                    scope="col"
                    data-priority="3"
                  >
                    {t("rule")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <Link
                        to={`/events/${encodeURIComponent(event.id)}?${scopeQuery}`}
                      >
                        {when(event.at)}
                      </Link>
                    </td>
                    <td>{event.service}</td>
                    <td>{actionText(event.action)}</td>
                    <td className="mono">{event.route ?? "—"}</td>
                    <td className="mono">{event.rule ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </DetailLayout>
    </div>
  );
}
