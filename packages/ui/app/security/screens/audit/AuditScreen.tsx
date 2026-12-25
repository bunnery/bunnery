/**
 * The audit log (ui.md §8, control-plane.md §6): every entry, newest first,
 * a page at a time with the cursor trail in the URL, filtered by actor,
 * the person acting for them (`realActor`: an admin impersonating an
 * operator), action, time and (off `global`) the scope on screen; an entry
 * made on an operator's behalf reads "B (by X)"; each entry opens its
 * detail. Beside it, the chain's state and, with `audit:export`, the
 * export (JSON Lines of the filter's time range, behind a step-up).
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { errorFromResponse, isApiError } from "../../api/errors";
import { realActorOf } from "../../components/actor";
import { download } from "../../components/download";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import {
  fromLocalInput,
  toLocalInput,
  useUrlParams,
  when,
} from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import { withStepUp } from "../../stepUp";
import { AuditVerify } from "./AuditVerify";
import { auditFiltersOf, auditKeys, auditQuery, phaseOf } from "./auditQueries";
import { AUDIT_TEXT } from "./text";
import { OperatorName } from "../../components/OperatorName";
import { actorKindOf } from "../../components/operatorNames";

/** Props of {@link AuditScreen}. */
export interface AuditScreenProps {
  /** The scope on screen: `global` shows every scope's entries. */
  scope: string;
}

/** See the module's description. */
export function AuditScreen({ scope }: AuditScreenProps) {
  const t = useText(AUDIT_TEXT);
  const { client, base, fetch } = useSecurityClient();
  const { params, set } = useUrlParams();
  const position = useUrlCursor(50);
  const filters = auditFiltersOf(params);
  const canExport = useCan("audit:export");
  const [exported, setExported] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const page = useQuery({
    queryKey: auditKeys.list(scope, filters, position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/audit", {
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
            ...auditQuery(scope, filters),
          },
          signal,
        }),
      ),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  /** Downloads the export of the filter's time range, after a step-up. */
  const exportLog = async () => {
    setExporting(true);
    setExported(null);
    try {
      const query = new URLSearchParams();
      if (filters.since !== undefined)
        query.set("since", String(filters.since));
      if (filters.until !== undefined)
        query.set("until", String(filters.until));
      const suffix = query.size === 0 ? "" : `?${query.toString()}`;
      const text = await withStepUp(async () => {
        const response = await fetch(`${base}/audit/export${suffix}`);
        if (!response.ok) throw await errorFromResponse(response);
        return await response.text();
      });
      const lines = text === "" ? 0 : text.trimEnd().split("\n").length;
      download(
        `audit-${new Date().toISOString().slice(0, 10)}.jsonl`,
        text,
        "application/x-ndjson",
      );
      setExported(t("exported", { count: lines }));
    } catch (error) {
      setExported(
        isApiError(error)
          ? t("exportFailedDetail", { detail: error.detail ?? error.title })
          : t("exportFailed"),
      );
    } finally {
      setExporting(false);
    }
  };
  return (
    <div
      className="screen"
      data-testid="audit"
    >
      <PageHeader
        title={
          scope === "global"
            ? t("titleEvery")
            : t("title", { scope: scopeLabel(scope) })
        }
        {...(canExport
          ? {
              actions: (
                <Button
                  size="sm"
                  data-testid="audit-export"
                  disabled={exporting}
                  onClick={() => void exportLog()}
                >
                  {exporting ? t("exporting") : t("export")}
                </Button>
              ),
            }
          : {})}
      />
      {exported === null ? null : (
        <p
          role="status"
          data-testid="audit-export-outcome"
        >
          {exported}
        </p>
      )}
      <AuditVerify />
      <Toolbar
        label={t("filters")}
        search={
          <>
            <label>
              {t("actor")}{" "}
              <input
                placeholder={t("actorExample")}
                className="input"
                defaultValue={filters.actor}
                data-testid="filter-actor"
                onBlur={(e) => set("actor", e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    set("actor", e.currentTarget.value.trim());
                }}
              />
            </label>
          </>
        }
        filters={
          <>
            <label>
              {t("action")}{" "}
              <input
                className="input"
                placeholder={t("actionExample")}
                defaultValue={filters.action}
                data-testid="filter-action"
                onBlur={(e) => set("action", e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    set("action", e.currentTarget.value.trim());
                }}
              />
            </label>
            <label>
              {t("from")}{" "}
              <input
                className="input"
                type="datetime-local"
                value={toLocalInput(filters.since)}
                data-testid="filter-since"
                onChange={(e) =>
                  set("since", String(fromLocalInput(e.target.value) ?? ""))
                }
              />
            </label>
            <label>
              {t("to")}{" "}
              <input
                className="input"
                type="datetime-local"
                value={toLocalInput(filters.until)}
                data-testid="filter-until"
                onChange={(e) =>
                  set("until", String(fromLocalInput(e.target.value) ?? ""))
                }
              />
            </label>
          </>
        }
        more={
          <>
            <label>
              {t("realActor")}{" "}
              <input
                placeholder={t("realActorExample")}
                title={t("realActorHint")}
                className="input"
                defaultValue={filters.realActor}
                data-testid="filter-real-actor"
                onBlur={(e) => set("realActor", e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    set("realActor", e.currentTarget.value.trim());
                }}
              />
            </label>
            <label>
              {t("order")}{" "}
              <select
                data-always-set
                className="input"
                value={filters.direction}
                data-testid="filter-direction"
                onChange={(e) =>
                  set("direction", e.target.value === "asc" ? "asc" : "")
                }
              >
                <option value="desc">{t("newestFirst")}</option>
                <option value="asc">{t("oldestFirst")}</option>
              </select>
            </label>
          </>
        }
        activeCount={
          (filters.realActor === "" ? 0 : 1) +
          (filters.direction === "asc" ? 1 : 0)
        }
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
            label={t("table")}
            testId="audit-table"
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="audit-empty">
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
                <th scope="col">{t("columnNumber")}</th>
                <th scope="col">{t("columnWhen")}</th>
                <th scope="col">{t("columnActor")}</th>
                <th scope="col">{t("columnAction")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("columnScope")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("columnPhase")}
                </th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((entry) => (
                <tr
                  key={entry.n}
                  data-testid="audit-row"
                >
                  <td>
                    <Link to={`/audit/${entry.n}?${scopeQuery}`}>
                      {entry.n}
                    </Link>
                  </td>
                  <td>{when(entry.at)}</td>
                  <td data-testid="audit-actor">
                    <OperatorName
                      id={entry.actor}
                      realActor={realActorOf(entry.entry)}
                      lookup={actorKindOf(entry.entry) === "operator"}
                    />
                  </td>
                  <td>{entry.action}</td>
                  <td>{scopeLabel(entry.scope)}</td>
                  <td>{phaseOf(entry)}</td>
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
    </div>
  );
}
