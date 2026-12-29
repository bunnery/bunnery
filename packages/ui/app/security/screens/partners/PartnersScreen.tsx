/**
 * `/partners`: the partner clients, a page at a time: each one's id and
 * partner, how it signs in, signs its calls and binds its tokens, when it
 * last made a call that verified, and whether it is on. Above them, a
 * banner names every sealed signing secret that does not open (their
 * calls are refused until it is replaced). With `partners:write`, **New
 * client** opens the form. Without partners on the control plane (its
 * routes answer `404`), it says what the host must add.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "../../../kit/components/Badge";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { revealOnLeave } from "../../../kit/components/reveal";
import { Table } from "../../../kit/components/Table";
import { useText } from "../../../kit/i18n/context";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { notConfigured } from "../agents/agentQueries";
import { ALG_KEY, partnerKeys } from "./partnerModel";
import { PARTNERS_LIST_TEXT } from "./text";

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link PartnersScreen}. */
export interface PartnersScreenProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function PartnersScreen({ scope }: PartnersScreenProps) {
  const { client } = useSecurityClient();
  const t = useText(PARTNERS_LIST_TEXT);
  const position = useUrlCursor(50);
  const canWrite = useCan("partners:write");
  const page = useQuery({
    queryKey: partnerKeys.list(position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/partners/clients", {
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
  const unreadable = useQuery({
    queryKey: partnerKeys.unreadable,
    enabled: !page.isError,
    queryFn: ({ signal }) =>
      dataOf(client.get("/partners/unreadable", { signal })),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const off = page.isError && notConfigured(page.error);
  const newClient = (
    <Link
      className="btn btn-primary btn-sm"
      to={`/partners/new?${scopeQuery}`}
      data-testid="new-partner"
    >
      {t("newClient")}
    </Link>
  );
  return (
    <div
      className="screen"
      data-testid="partners"
    >
      <PageHeader
        title={t("title")}
        description={t("description")}
        {...(off
          ? {}
          : {
              actions: (
                <div className="partner-actions">
                  <Link
                    className="btn btn-ghost btn-sm"
                    to={`/partners/settings?${scopeQuery}`}
                    data-testid="partner-settings-link"
                  >
                    {t("settings")}
                  </Link>
                  <Link
                    className="btn btn-ghost btn-sm"
                    to={`/partners/signature-base?${scopeQuery}`}
                    data-testid="partner-tool-link"
                  >
                    {t("tool")}
                  </Link>
                  {canWrite ? newClient : null}
                </div>
              ),
            })}
      />
      {(unreadable.data?.items.length ?? 0) > 0 ? (
        <div
          className="notice notice--danger partner-unreadable"
          role="alert"
          data-testid="partners-unreadable"
        >
          <p className="partner-unreadable-title">
            {t("unreadableTitle", {
              count: unreadable.data!.items.length,
            })}
          </p>
          <p>{t("unreadableBody")}</p>
          <ul>
            {unreadable.data!.items.map((item) => (
              <li key={`${item.clientId} ${item.keyId}`}>
                <Link
                  to={`/partners/clients/${encodeURIComponent(item.clientId)}?${scopeQuery}`}
                >
                  {t("unreadableItem", {
                    client: item.clientId,
                    keyId: item.keyId,
                    since: new Date(item.since).toLocaleString(),
                  })}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {page.isPending ? (
        <ListSkeleton label={t("loading")} />
      ) : page.isError ? (
        off ? (
          <p data-testid="partners-off">{t.rich("off", { code: codeTag })}</p>
        ) : (
          <ErrorView
            error={page.error}
            title={t("error")}
            onRetry={() => void page.refetch()}
          />
        )
      ) : (
        <>
          <Table
            label={t("tableLabel")}
            testId="partners-table"
            empty={
              page.data.items.length === 0 ? (
                <div data-testid="partners-empty">
                  <EmptyState
                    title={t("emptyTitle")}
                    description={t("emptyDescription")}
                    {...(canWrite ? { action: newClient } : {})}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("colClient")}</th>
                <th scope="col">{t("colSignIn")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colSigning")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("colBinding")}
                </th>
                <th scope="col">{t("colLastCall")}</th>
                <th scope="col">{t("colState")}</th>
              </tr>
            </thead>
            <tbody>
              {page.data.items.map((item) => {
                const used = item.lastUsedAt;
                return (
                  <tr
                    key={item.id}
                    data-testid="partner-row"
                  >
                    <td>
                      <Link
                        to={`/partners/clients/${encodeURIComponent(item.id)}?${scopeQuery}`}
                      >
                        {item.id}
                      </Link>
                      {item.partner === undefined ? null : (
                        <span className="muted partner-name">
                          {item.partner}
                        </span>
                      )}
                    </td>
                    <td>{t(`method_${item.clientAuth.method}`)}</td>
                    <td>{t(ALG_KEY[item.requestSigning.alg])}</td>
                    <td>{t(`binding_${item.tokenBinding.mode}`)}</td>
                    <td
                      className="partner-last-call"
                      data-testid="partner-last-call"
                    >
                      {used === undefined ? (
                        <span className="muted">{t("notSeen")}</span>
                      ) : (
                        <time dateTime={new Date(used).toISOString()}>
                          {new Date(used).toLocaleString()}
                        </time>
                      )}
                    </td>
                    <td>
                      <Badge tone={item.active ? "success" : "neutral"}>
                        {item.active ? t("active") : t("inactive")}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pagerLabel")}
          />
        </>
      )}
    </div>
  );
}

/** The table's shape while it loads. */
function ListSkeleton({ label }: { label: string }) {
  return (
    <div
      ref={revealOnLeave}
      className="card partner-skeleton"
      data-testid="partners-skeleton"
      aria-busy="true"
      aria-label={label}
      role="status"
    >
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="partner-skeleton-row"
        >
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line partner-skeleton-short" />
        </div>
      ))}
    </div>
  );
}
