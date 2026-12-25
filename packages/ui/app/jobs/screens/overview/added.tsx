import type { ReactNode } from "react";
import type { TimeRange } from "../../analytics/range";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ADDED_BY_STATE_POLL_MS,
  addedByStateKey,
  getAddedByState,
} from "../../api/added";
import { JOB_STATES } from "../../api/contract";
import { Spinner } from "../../../kit/components/Spinner";
import { useApiClient } from "../../context";
import { useFormat, useText } from "../../../kit/i18n";
import { usePollInterval } from "../../live";
import { OVERVIEW_ADDED_TEXT } from "./addedText";
import { STATE_TEXT, stateLabel } from "../../components/stateText";

/** The title's `<muted>` tag: the qualifier, dimmed. */
function mutedTag(children: ReactNode): ReactNode {
  return <span className="muted">{children}</span>;
}

/** Props of {@link AddedByStateGroup}. */
export interface AddedByStateGroupProps {
  /** The range the tile is read over (the Jobs section's). */
  range: TimeRange;
}

/**
 * The "Over the range" tile's second group: of the jobs **added** in the
 * range and still stored, how many are in each state now
 * (`GET /overview/added`). Rendered only where `features.addedByState` is
 * true, and polled every {@link ADDED_BY_STATE_POLL_MS}, relaxed further
 * while live, since each read counts job records. While live, job events
 * re-read it too, gathered for two seconds (`useOverviewLive`).
 */
export function AddedByStateGroup({ range }: AddedByStateGroupProps) {
  const t = useText(OVERVIEW_ADDED_TEXT);
  const ts = useText(STATE_TEXT);
  const f = useFormat();
  const api = useApiClient();
  const refetchInterval = usePollInterval(ADDED_BY_STATE_POLL_MS);
  const added = useQuery({
    queryKey: addedByStateKey(range),
    queryFn: ({ signal }) => getAddedByState(api, range, signal),
    refetchInterval,
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <p className="range-group-title">
        {t.rich("title", { muted: mutedTag })}
      </p>
      {added.data ? (
        <dl className="range-cells">
          {JOB_STATES.map((state) => (
            <div
              key={state}
              className={`range-cell state-${state}`}
            >
              <dt>{stateLabel(ts, state)}</dt>
              <dd>{f.number(added.data.counts[state])}</dd>
            </div>
          ))}
          <div className="range-cell range-cell-total">
            <dt>{t("total")}</dt>
            <dd>{f.number(added.data.total)}</dd>
          </div>
        </dl>
      ) : added.isError ? (
        <p className="range-note">
          {t("error", { message: added.error.message })}
        </p>
      ) : (
        <Spinner label={t("loading")} />
      )}
      <p className="range-note">{t("note")}</p>
    </>
  );
}
