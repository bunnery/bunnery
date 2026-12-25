/**
 * The delivery log and the dead letters (`GET /alerts/deliveries`,
 * `/alerts/dead-letters`): each try's channel, alert kind, severity,
 * outcome and reason (never the message), a page at a time, filtered by
 * channel. With `alerts:write`, a dead letter is **Replayed** (queued
 * again).
 */
import { EmptyState } from "../../../kit/components/EmptyState";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useUrlParams, when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { useGlobalCanFn } from "../../meta/hooks";
import { alertKeys } from "./alertQueries";
import { ALERT_LOG_TEXT, ALERTS_TEXT } from "./text";

/** A delivery's outcome's message. */
const OUTCOME_KEYS = {
  sent: "outcomeSent",
  failed: "outcomeFailed",
  dead: "outcomeDead",
} as const satisfies Record<
  "sent" | "failed" | "dead",
  keyof typeof ALERT_LOG_TEXT.messages
>;

/** The channel filter, shared by both lists. */
function ChannelFilter() {
  const t = useText(ALERT_LOG_TEXT);
  const { params, set } = useUrlParams();
  return (
    <Toolbar
      label={t("filtersLabel")}
      search={
        <label>
          {t("channel")}{" "}
          <input
            placeholder={t("channelExample")}
            className="input"
            defaultValue={params.get("channel") ?? ""}
            data-testid="filter-channel"
            onBlur={(e) => set("channel", e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter")
                set("channel", e.currentTarget.value.trim());
            }}
          />
        </label>
      }
    />
  );
}

/** The outcome's badge. */
function Outcome({ outcome }: { outcome: "sent" | "failed" | "dead" }) {
  const t = useText(ALERT_LOG_TEXT);
  return (
    <Badge
      tone={
        outcome === "sent"
          ? "success"
          : outcome === "failed"
            ? "warning"
            : "danger"
      }
    >
      {t(OUTCOME_KEYS[outcome])}
    </Badge>
  );
}

/** The delivery log. */
export function Deliveries() {
  const t = useText(ALERT_LOG_TEXT);
  const ta = useText(ALERTS_TEXT);
  const { client } = useSecurityClient();
  const { params } = useUrlParams();
  const position = useUrlCursor(50);
  const channel = params.get("channel") ?? "";
  const page = useQuery({
    queryKey: alertKeys.deliveries(channel, position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/alerts/deliveries", {
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
            ...(channel === "" ? {} : { channel }),
          },
          signal,
        }),
      ),
  });
  return (
    <section
      aria-label={t("deliveriesLabel")}
      data-testid="alerts-deliveries"
    >
      <ChannelFilter />
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("deliveriesLoadFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("deliveriesLabel")}
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="deliveries-empty">
                  <EmptyState
                    title={t("deliveriesEmptyTitle")}
                    description={t("deliveriesEmptyDescription")}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("whenHeader")}</th>
                <th scope="col">{t("channelHeader")}</th>
                <th scope="col">{t("alertHeader")}</th>
                <th scope="col">{t("severityHeader")}</th>
                <th scope="col">{t("outcomeHeader")}</th>
                <th scope="col">{t("triesHeader")}</th>
                <th scope="col">{t("whyHeader")}</th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((item) => (
                <tr
                  key={`${item.id}-${item.attempts}`}
                  data-testid="delivery-row"
                >
                  <td>{when(item.at)}</td>
                  <td>{item.channelId}</td>
                  <td>{item.kind}</td>
                  <td>
                    {item.severity == null
                      ? ta("digest")
                      : ta("severity", { severity: item.severity })}
                  </td>
                  <td>
                    <Outcome outcome={item.outcome} />
                  </td>
                  <td>{item.attempts}</td>
                  <td>{item.reason ?? ta("none")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("deliveriesPager")}
          />
        </>
      )}
    </section>
  );
}

/** The dead letters. */
export function DeadLetters() {
  const t = useText(ALERT_LOG_TEXT);
  const ta = useText(ALERTS_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const { params } = useUrlParams();
  const position = useUrlCursor(50);
  const canWrite = useGlobalCanFn()("alerts:write");
  const [message, setMessage] = useState<string | null>(null);
  const channel = params.get("channel") ?? "";
  const page = useQuery({
    queryKey: alertKeys.deadLetters(channel, position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/alerts/dead-letters", {
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
            ...(channel === "" ? {} : { channel }),
          },
          signal,
        }),
      ),
  });
  const replay = async (id: string) => {
    setMessage(null);
    try {
      await dataOf(
        client.post("/alerts/dead-letters/:id/replay", { params: { id } }),
      );
      setMessage(t("replayed", { id }));
      await queryClient.invalidateQueries({ queryKey: ["alerts"] });
    } catch (error) {
      setMessage(
        isApiError(error)
          ? t("replayFailedWith", { reason: error.detail ?? error.title })
          : t("replayFailed"),
      );
    }
  };
  return (
    <section
      aria-label={t("deadLabel")}
      data-testid="alerts-dead-letters"
    >
      <ChannelFilter />
      {message === null ? null : (
        <p
          role="status"
          data-testid="replay-outcome"
        >
          {message}
        </p>
      )}
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("deadLoadFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("deadLabel")}
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="dead-letters-empty">
                  <EmptyState
                    title={t("deadEmptyTitle")}
                    description={t("deadEmptyDescription")}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("diedHeader")}</th>
                <th scope="col">{t("channelHeader")}</th>
                <th scope="col">{t("alertHeader")}</th>
                <th scope="col">{t("severityHeader")}</th>
                <th scope="col">{t("triesHeader")}</th>
                <th scope="col">{t("lastFailureHeader")}</th>
                {canWrite ? <th scope="col">{t("replay")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((item) => (
                <tr
                  key={item.id}
                  data-testid="dead-letter-row"
                >
                  <td>{when(item.diedAt)}</td>
                  <td>{item.channelId}</td>
                  <td>{item.kind}</td>
                  <td>
                    {item.severity == null
                      ? ta("digest")
                      : ta("severity", { severity: item.severity })}
                  </td>
                  <td>{item.attempts}</td>
                  <td>{item.reason}</td>
                  {canWrite ? (
                    <td>
                      <Button
                        size="sm"
                        data-testid="dead-letter-replay"
                        onClick={() => void replay(item.id)}
                      >
                        {t("replay")}
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("deadPager")}
          />
        </>
      )}
    </section>
  );
}
