import type { TimeRange } from "../analytics/range";
import type { ApiClient } from "./client";
import type { AddedByStateDto } from "./types";
import { rangeBounds } from "../analytics/range";
import { queryKeys } from "./queryKeys";
import { typedModule } from "./typedModule";

/**
 * `GET /overview/added`: of the jobs added during a range, how many are in
 * each state now. Served only where `meta.features.addedByState` is `true`;
 * nothing here may be called otherwise (the route does not exist there).
 *
 * Imported only by the Overview's lazy added-by-state group, so none of it
 * reaches the entry bundle.
 */

/** How often the group re-reads: it counts job records, so far slower than the Overview's 5 s (the contract asks for 15–30 s). */
export const ADDED_BY_STATE_POLL_MS = 20_000;

/**
 * The `from`/`to` one read sends: the range resolved against `now`.
 *
 * Sent as is. The API refuses a span over `MAX_ADDED_BY_STATE_SPAN_MS`, and no
 * range the app can hold is longer: the range model caps every span at
 * `MAX_RANGE_MS`, which is not above it (`addedByState.test.ts` holds that,
 * so a contract change that splits the two fails there, not in a user's
 * Overview).
 */
export function addedByStateRequest(
  range: TimeRange,
  now = Date.now(),
): {
  /** Start, epoch ms, inclusive. */
  from: number;
  /** End, epoch ms, exclusive. */
  to: number;
} {
  return rangeBounds(range, now);
}

/**
 * The query key of one read, under `queryKeys.addedByStateAll`. A preset is
 * keyed by its length, a custom range by its instants — as the analytics keys
 * are — so a rolling window is one entry that refetches. Deliberately not
 * under `["overview"]`: the live updates invalidate that prefix 250 ms after
 * any job event, which would turn this costly count into one read per burst.
 * The Overview refreshes it on events too, but gathered for
 * `RANGE_LIVE_DELAY_MS` (`useOverviewLive`).
 */
export function addedByStateKey(range: TimeRange) {
  return [
    queryKeys.addedByStateAll[0],
    range.kind === "preset"
      ? { seconds: range.seconds }
      : { from: range.from, to: range.to },
  ] as const;
}

/** `GET /overview/added?from&to`, summed over every queue the caller may see. */
export async function getAddedByState(
  api: ApiClient,
  range: TimeRange,
  signal?: AbortSignal,
): Promise<AddedByStateDto> {
  const { dataOf, typedApi } = await typedModule();
  const { from, to } = addedByStateRequest(range);
  return dataOf(
    typedApi(api).client.get("/overview/added", {
      query: { from, to },
      signal,
    }),
    "/overview/added",
  );
}
