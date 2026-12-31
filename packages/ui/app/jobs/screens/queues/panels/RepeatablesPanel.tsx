import type {
  DisableRepeatableResultDto,
  EnableRepeatableResultDto,
  RepeatableDto,
} from "../../../api/types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  disableRepeatable,
  enableRepeatable,
  listRepeatables,
  mutationInvalidations,
  queueKeys,
  removeRepeatable,
} from "../../../api/queues";
import { Badge } from "../../../../kit/components/Badge";
import { Button } from "../../../../kit/components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { EmptyState } from "../../../../kit/components/EmptyState";
import { JsonView } from "../../../../kit/components/JsonView";
import { Pager } from "../../../../kit/components/Pager";
import { ProblemBanner } from "../../../components/ProblemBanner";
import { RelativeTime } from "../../../components/RelativeTime";
import { Spinner } from "../../../../kit/components/Spinner";
import { Table } from "../../../../kit/components/Table";
import { useFormat, useText } from "../../../../kit/i18n";
import { useClientPage } from "../../../../kit/components/useClientPage";
import { useApiClient } from "../../../context";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { useRefreshInterval } from "../live";
import { describeSchedule } from "../queueFormat";
import { EditRepeatableDataDialog } from "./EditRepeatableDataDialog";
import { explainSeriesError } from "./repeatableErrors";
import { REPEATABLES_TEXT } from "./text";

/**
 * Repeat series per page.
 *
 * Twenty: a series' row carries a schedule, a next run, its counts and a JSON
 * tree of its data, so it is a tall row inside a detail panel of the queue
 * screen — fewer than a bare list would take. A queue seldom has more, so the
 * panel usually shows no pager at all.
 */
const REPEATABLE_PAGE_SIZE = 20;

/** Props of {@link RepeatablesPanel}. */
export interface RepeatablesPanelProps {
  /** The queue whose repeat series are listed. */
  queue: string;
  /** Whether the caller may remove a series (`repeatables.remove`, not read-only). */
  canRemove: boolean;
  /** Whether the caller may disable a series (`repeatables.disable`, not read-only); offered on enabled ones. Defaults to `false`. */
  canDisable?: boolean;
  /** Whether the caller may enable a series (`repeatables.enable`, not read-only); offered on disabled ones. Defaults to `false`. */
  canEnable?: boolean;
  /** Whether the caller may replace a series' data (`repeatables.update`, an opt-in, not read-only); offered on every series. Defaults to `false`. */
  canEdit?: boolean;
}

/** A disable or enable of one series. */
export type RepeatableToggle = "disable" | "enable";

/** `GET /queues/:queue/repeatables?include=data`, with edit, remove, disable and enable. */
export function RepeatablesPanel({
  queue,
  canRemove,
  canDisable = false,
  canEnable = false,
  canEdit = false,
}: RepeatablesPanelProps) {
  const api = useApiClient();
  const t = useText(REPEATABLES_TEXT);
  const f = useFormat();
  const [removing, setRemoving] = useState<RepeatableDto | null>(null);
  const [editing, setEditing] = useState<RepeatableDto | null>(null);
  const refetchInterval = useRefreshInterval("repeatables");
  const repeatables = useQuery({
    queryKey: queueKeys.repeatables(queue),
    queryFn: ({ signal }) => listRepeatables(api, queue, signal),
    refetchInterval,
  });
  const remove = useApiMutation({
    mutationFn: (key: string) => removeRepeatable(api, queue, key),
    successMessage: (_result, key) => t("removed", { key }),
    invalidate: mutationInvalidations(queue),
    toastErrors: false,
  });
  const toggle = useApiMutation({
    mutationFn: async ({
      key,
      to,
    }: {
      key: string;
      to: RepeatableToggle;
    }): Promise<DisableRepeatableResultDto | EnableRepeatableResultDto> => {
      try {
        return to === "disable"
          ? await disableRepeatable(api, queue, key)
          : await enableRepeatable(api, queue, key);
      } catch (error) {
        throw explainSeriesError(error, key);
      }
    },
    successMessage: (_result, { key, to }) =>
      to === "disable" ? t("disabled", { key }) : t("enabled", { key }),
    errorTitle: t("toggleFailed"),
    invalidate: mutationInvalidations(queue),
  });
  // Cut before the guards below: the page is a hook, and the panel returns
  // early while the list loads or fails.
  const items = repeatables.data?.items ?? [];
  const page = useClientPage(items, REPEATABLE_PAGE_SIZE);
  if (repeatables.isPending) {
    return (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  if (repeatables.isError) {
    return (
      <ProblemBanner
        error={repeatables.error}
        title={t("loadFailed")}
        onRetry={() => void repeatables.refetch()}
      />
    );
  }
  // An actions column only when some row has a button in it. Decided over
  // every series, not the page, so a column cannot appear on one page and
  // vanish on the next.
  const hasActions =
    canRemove ||
    canEdit ||
    items.some((series) => (series.disabled ? canEnable : canDisable));
  if (items.length === 0) {
    return (
      <EmptyState
        title={t("emptyTitle")}
        description={t("emptyDescription")}
      />
    );
  }
  return (
    <>
      <Table label={t("tableLabel", { queue })}>
        <thead>
          <tr>
            <th scope="col">{t("keyHeader")}</th>
            <th scope="col">{t("nameHeader")}</th>
            <th scope="col">{t("scheduleHeader")}</th>
            <th scope="col">{t("nextRunHeader")}</th>
            <th
              scope="col"
              className="num"
              data-priority="3"
            >
              {t("runsHeader")}
            </th>
            <th
              scope="col"
              data-priority="2"
            >
              {t("dataHeader")}
            </th>
            {hasActions && (
              <th scope="col">
                <span className="visually-hidden">{t("actionsHeader")}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {page.rows.map((series) => (
            <tr
              key={series.key}
              data-testid={`repeatable-row-${series.key}`}
            >
              <th scope="row">
                <code>{series.key}</code>
                {series.disabled && (
                  <>
                    {" "}
                    <Badge
                      tone="warning"
                      title={t("disabledHint")}
                    >
                      {t("disabledBadge")}
                    </Badge>
                  </>
                )}
              </th>
              <td>{series.name}</td>
              <td>{describeSchedule(series)}</td>
              <td data-testid={`repeatable-next-${series.key}`}>
                {series.disabled ? (
                  t("pausedDisabled")
                ) : (
                  <RelativeTime value={series.nextRunAt} />
                )}
              </td>
              <td className="num">
                {f.number(series.count, { maximumFractionDigits: 0 })}
                {series.limit !== undefined &&
                  ` / ${f.number(series.limit, { maximumFractionDigits: 0 })}`}
              </td>
              <td className="repeatable-data">
                {series.data === undefined ? (
                  "—"
                ) : (
                  <JsonView
                    value={series.data}
                    label={t("dataLabel", { key: series.key })}
                    expandDepth={0}
                  />
                )}
              </td>
              {hasActions && (
                <td>
                  <div className="repeatable-actions">
                    {canEdit && (
                      <Button
                        size="sm"
                        aria-label={t("editLabel", { key: series.key })}
                        onClick={() => setEditing(series)}
                      >
                        {t("edit")}
                      </Button>
                    )}
                    {canDisable && !series.disabled && (
                      <ToggleButton
                        series={series}
                        to="disable"
                        pending={
                          toggle.isPending &&
                          toggle.variables?.key === series.key
                        }
                        onClick={() =>
                          toggle.mutate({ key: series.key, to: "disable" })
                        }
                      />
                    )}
                    {canEnable && series.disabled && (
                      <ToggleButton
                        series={series}
                        to="enable"
                        pending={
                          toggle.isPending &&
                          toggle.variables?.key === series.key
                        }
                        onClick={() =>
                          toggle.mutate({ key: series.key, to: "enable" })
                        }
                      />
                    )}
                    {canRemove && (
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={t("removeLabel", { key: series.key })}
                        onClick={() => setRemoving(series)}
                      >
                        {t("remove")}
                      </Button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {page.paged && (
        <Pager
          label={t("pagerLabel")}
          offset={page.offset}
          limit={page.limit}
          total={page.total}
          itemCount={page.rows.length}
          onChange={page.onChange}
        />
      )}
      <EditRepeatableDataDialog
        queue={queue}
        series={editing}
        onClose={() => setEditing(null)}
      />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t("confirmTitle", { key: removing?.key ?? "" })}
        description={t("confirmDescription")}
        variant="danger"
        confirmLabel={t("confirmLabel")}
        onConfirm={() =>
          removing ? remove.mutateAsync(removing.key) : undefined
        }
      />
    </>
  );
}

/** Props of {@link ToggleButton}. */
interface ToggleButtonProps {
  /** The series the button acts on. */
  series: RepeatableDto;
  /** What it does. */
  to: RepeatableToggle;
  /** Whether this series' request is in flight. */
  pending: boolean;
  /** Sends the request. */
  onClick: () => void;
}

/** A series' Disable or Enable button: idempotent, so it asks no confirmation. */
function ToggleButton({ series, to, pending, onClick }: ToggleButtonProps) {
  const t = useText(REPEATABLES_TEXT);
  const disabling = to === "disable";
  return (
    <Button
      size="sm"
      aria-label={t(disabling ? "disableLabel" : "enableLabel", {
        key: series.key,
      })}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={onClick}
    >
      {pending
        ? t(disabling ? "disabling" : "enabling")
        : t(disabling ? "disable" : "enable")}
    </Button>
  );
}
