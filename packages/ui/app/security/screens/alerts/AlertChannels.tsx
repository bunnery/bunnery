/**
 * The alert channels (README §9.3; `alerts:read` on `global`): webhooks,
 * Slack-compatible webhooks and email, each with where it posts (scheme
 * and host only: the URL is write-only) and which of the control plane's
 * own alerts it receives. With `alerts:write` on `global`, **New channel**.
 */
import { EmptyState } from "../../../kit/components/EmptyState";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useQuery } from "@tanstack/react-query";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useGlobalCanFn } from "../../meta/hooks";
import { Link } from "../../router";
import { alertKeys } from "./alertQueries";
import { ALERT_CHANNELS_TEXT, ALERTS_TEXT } from "./text";

/** See the module's description. */
export function AlertChannels({ scope }: { scope: string }) {
  const t = useText(ALERT_CHANNELS_TEXT);
  const ta = useText(ALERTS_TEXT);
  const { client } = useSecurityClient();
  const position = useUrlCursor(50);
  const can = useGlobalCanFn();
  const page = useQuery({
    queryKey: alertKeys.channels(position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/alerts/channels", {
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
    <section
      aria-label={t("label")}
      data-testid="alerts-channels"
    >
      {can("alerts:write") ? (
        <Toolbar
          label={t("actionsLabel")}
          actions={
            <Link
              className="btn btn-primary btn-sm"
              to={`/alerts/channels/new?${scopeQuery}`}
              data-testid="new-alert-channel"
            >
              {t("newChannel")}
            </Link>
          }
        />
      ) : null}
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("loadFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("label")}
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="alert-channels-empty">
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
                <th scope="col">{t("channelHeader")}</th>
                <th scope="col">{t("typeHeader")}</th>
                <th scope="col">{t("sendsToHeader")}</th>
                <th scope="col">{t("receivesHeader")}</th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((channel) => (
                <tr
                  key={channel.id}
                  data-testid="alert-channel-row"
                >
                  <td>
                    <Link
                      to={`/alerts/channels/${encodeURIComponent(channel.id)}?${scopeQuery}`}
                    >
                      {channel.name}
                    </Link>
                  </td>
                  <td>{ta("channelType", { type: channel.type })}</td>
                  <td>{channel.url ?? channel.to?.join(", ") ?? ta("none")}</td>
                  <td>
                    {channel.receives === undefined
                      ? ta("none")
                      : channel.receives.minSeverity === undefined
                        ? channel.receives.kinds.join(", ")
                        : t("receivesFrom", {
                            kinds: channel.receives.kinds.join(", "),
                            severity: ta("severity", {
                              severity: channel.receives.minSeverity,
                            }),
                          })}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pagerLabel")}
          />
        </>
      )}
    </section>
  );
}
