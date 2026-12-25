/**
 * The bans list (ui.md §4.2): the control plane's bans on the scope and
 * under it, a page at a time with the cursor trail in the URL, filtered by
 * state, subject kind, source (the sources that exist: manual, and
 * automatic once agents report their engines' bans), rule and subject (an
 * address finds the ranges holding it), sorted by start or end. Live: a new
 * ban never moves the page; it is counted in an "N new — show" chip.
 * The kit's page header and toolbar (layout PR 5b): the search, State and
 * Source inline, the rest behind "Filters".
 */
import type { BanDto, BanFilters } from "./banQueries";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useFormat, useText } from "../../../kit/i18n";
import { Button } from "../../../kit/components/Button";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { Subject } from "../../components/Subject";
import { UrlPager } from "../../components/UrlPager";
import { PAGE_PARAM, useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useNewCount } from "../../live/hooks";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { useRouter } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { banKeys, filtersOf, listQuery, when } from "./banQueries";
import { BANS_TEXT } from "./bansText";
import { BulkLiftDialog } from "./BulkLiftDialog";
import { actionText } from "../../actionText";

/** Props of {@link BansScreen}. */
export interface BansScreenProps {
  /** The scope on screen. */
  scope: string;
}

/** A ban's state, for people: its message's key. */
function stateOf(ban: BanDto): keyof typeof BANS_TEXT.messages {
  if (ban.active)
    return ban.expiresAt === null ? "inForcePermanent" : "inForce";
  return ban.liftedAt === null ? "expired" : "lifted";
}

/** See the module's description. */
export function BansScreen({ scope }: BansScreenProps) {
  const t = useText(BANS_TEXT);
  const f = useFormat();
  const { client } = useSecurityClient();
  const { location, navigate } = useRouter();
  const position = useUrlCursor(50);
  const filters = filtersOf(location.search);
  const canWrite = useCan("bans:write");
  const canAnalytics = useCan("analytics:read");
  const [lifting, setLifting] = useState(false);
  const page = useQuery({
    queryKey: banKeys.list(scope, filters, position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/bans", {
          query: {
            scope,
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
            ...listQuery(filters),
          },
          signal,
        }),
      ),
  });
  // The source filter offers automatic bans only once some exist.
  const autoExists = useQuery({
    queryKey: banKeys.autoExists(scope),
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (
        await dataOf(
          client.get("/bans", {
            query: { scope, source: "auto", limit: 1 },
            signal,
          }),
        )
      ).items.length > 0,
  });
  // New bans since the newest on screen: counted, never inserted.
  const newest = page.data?.items[0]?.createdAt ?? 0;
  const fresh = useNewCount(["ban"], (data) => {
    const ban = (data as { ban?: BanDto } | null)?.ban;
    return ban !== undefined && ban.active && ban.createdAt > newest;
  });
  /** Moves to `next` filters, back to the first page. */
  const setFilter = (name: keyof BanFilters, value: string) => {
    const params = new URLSearchParams(location.search);
    if (value === "") params.delete(name);
    else params.set(name, value);
    params.delete(PAGE_PARAM);
    const query = params.toString();
    navigate(`${location.path ?? "/bans"}${query === "" ? "" : `?${query}`}`);
  };
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  return (
    <div
      className="screen"
      data-testid="bans"
    >
      <PageHeader
        title={t("title", { scope: scopeLabel(scope) })}
        actions={
          <>
            {canAnalytics ? (
              <Link
                className="btn btn-secondary btn-sm"
                to={`/bans/auto?${scopeQuery}`}
              >
                {t("automatic")}
              </Link>
            ) : null}
            {canWrite ? (
              <>
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="bulk-lift-open"
                  onClick={() => setLifting(true)}
                >
                  {t("liftMatching")}
                </Button>
                <Link
                  className="btn btn-primary btn-sm"
                  to={`/bans/new?${scopeQuery}`}
                  data-testid="new-ban"
                >
                  {t("newBan")}
                </Link>
              </>
            ) : null}
          </>
        }
      />
      <Toolbar
        label={t("filters")}
        search={
          <>
            <label>
              {t("search")}{" "}
              <input
                className="input"
                type="search"
                placeholder={t("searchPlaceholder")}
                defaultValue={filters.search}
                data-testid="filter-search"
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    setFilter("search", e.currentTarget.value.trim());
                }}
              />
            </label>
          </>
        }
        filters={
          <>
            <label>
              {t("state")}{" "}
              <select
                data-always-set
                className="input"
                value={filters.state}
                onChange={(e) => setFilter("state", e.target.value)}
                data-testid="filter-state"
              >
                <option value="active">{t("stateActive")}</option>
                <option value="past">{t("statePast")}</option>
                <option value="all">{t("stateAll")}</option>
              </select>
            </label>
            <label>
              {t("source")}{" "}
              <select
                className="input"
                value={filters.source}
                onChange={(e) => setFilter("source", e.target.value)}
                data-testid="filter-source"
              >
                <option value="">{t("any")}</option>
                <option value="manual">{t("sourceManual")}</option>
                {autoExists.data === true || filters.source === "auto" ? (
                  <option value="auto">{t("sourceAuto")}</option>
                ) : null}
              </select>
            </label>
          </>
        }
        more={
          <>
            <label>
              {t("subject")}{" "}
              <select
                className="input"
                value={filters.kind}
                onChange={(e) => setFilter("kind", e.target.value)}
                data-testid="filter-kind"
              >
                <option value="">{t("any")}</option>
                <option value="ip">{t("kindIp")}</option>
                <option value="cidr">{t("kindCidr")}</option>
                <option value="user">{t("kindUser")}</option>
                <option value="apiKey">{t("kindApiKey")}</option>
              </select>
            </label>
            <label>
              {t("rule")}{" "}
              <input
                placeholder={t("rulePlaceholder")}
                className="input"
                defaultValue={filters.rule}
                data-testid="filter-rule"
                onBlur={(e) => setFilter("rule", e.target.value.trim())}
              />
            </label>
            <label>
              {t("order")}{" "}
              <select
                data-always-set
                className="input"
                value={`${filters.sort}:${filters.direction}`}
                data-testid="filter-sort"
                onChange={(e) => {
                  const [sort, direction] = e.target.value.split(":") as [
                    string,
                    string,
                  ];
                  const params = new URLSearchParams(location.search);
                  params.set("sort", sort);
                  params.set("direction", direction);
                  params.delete(PAGE_PARAM);
                  navigate(`${location.path ?? "/bans"}?${params.toString()}`);
                }}
              >
                <option value="created:desc">{t("newestFirst")}</option>
                <option value="created:asc">{t("oldestFirst")}</option>
                <option value="expires:asc">{t("endingSoonest")}</option>
                <option value="expires:desc">{t("endingLatest")}</option>
              </select>
            </label>
          </>
        }
        activeCount={
          (filters.kind === "" ? 0 : 1) + (filters.rule === "" ? 0 : 1)
        }
      />
      {fresh.count > 0 ? (
        <Button
          size="sm"
          data-testid="new-bans"
          onClick={() => {
            fresh.reset();
            if (position.depth > 0) {
              const params = new URLSearchParams(location.search);
              params.delete(PAGE_PARAM);
              navigate(`${location.path ?? "/bans"}?${params.toString()}`);
            } else void page.refetch();
          }}
        >
          {t("fresh", { count: fresh.count })}
        </Button>
      ) : null}
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("readError")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <Table
            label={t("table")}
            testId="bans-table"
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="bans-empty">
                  <EmptyState
                    title={t("emptyTitle")}
                    description={
                      filters.state === "active"
                        ? t("emptyActive")
                        : t("emptyAny")
                    }
                    {...(canWrite
                      ? {
                          action: (
                            <Link
                              className="btn btn-secondary btn-sm"
                              to={`/bans/new?${scopeQuery}`}
                            >
                              {t("newBan")}
                            </Link>
                          ),
                        }
                      : {})}
                  />
                </div>
              ) : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col">{t("subject")}</th>
                <th scope="col">{t("action")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("reason")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("source")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("started")}
                </th>
                <th scope="col">{t("ends")}</th>
                <th scope="col">{t("stateColumn")}</th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("writes")}
                </th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((ban) => (
                <tr
                  key={ban.id}
                  data-testid="ban-row"
                >
                  <td>
                    <Link
                      to={`/bans/${encodeURIComponent(ban.id)}?${scopeQuery}`}
                    >
                      <Subject
                        kind={ban.subject.type}
                        value={ban.subject.value}
                        {...(ban.country === undefined
                          ? {}
                          : { country: ban.country })}
                        {...(ban.asn === undefined ? {} : { asn: ban.asn })}
                      />
                    </Link>
                  </td>
                  <td>
                    {actionText(ban.action)}
                    {ban.action !== "captcha" ||
                    ban.profiles === undefined ? null : (
                      <span
                        className="muted"
                        data-testid="ban-profiles"
                      >
                        {" "}
                        {t("onlyOnProfiles", {
                          profiles: f.list(ban.profiles, "disjunction"),
                          count: ban.profiles.length,
                        })}
                      </span>
                    )}
                  </td>
                  <td>{ban.reason}</td>
                  <td>
                    {ban.source}
                    {ban.rule === undefined ? null : (
                      <span className="muted">
                        {" "}
                        {ban.step === undefined
                          ? t("sourceRule", { rule: ban.rule })
                          : t("sourceRuleStep", {
                              rule: ban.rule,
                              step: ban.step,
                            })}
                      </span>
                    )}
                  </td>
                  <td>{when(ban.createdAt)}</td>
                  <td>
                    {ban.expiresAt === null
                      ? t("permanent")
                      : when(ban.expiresAt)}
                  </td>
                  <td>{t(stateOf(ban))}</td>
                  <td>{f.number(ban.count)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pages")}
          />
        </>
      )}
      {canWrite ? (
        <BulkLiftDialog
          open={lifting}
          onClose={() => setLifting(false)}
          scope={scope}
          filters={filters}
        />
      ) : null}
    </div>
  );
}
