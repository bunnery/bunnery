/**
 * The CAPTCHA providers the agents report (`GET /agents`, the first 200,
 * `agents:read` on global), gathered by {@link reportedProviders}; read
 * again every 30 seconds, as often as the agents send a heartbeat.
 */
import { useQuery } from "@tanstack/react-query";
import { dataOf } from "../api/client";
import { useSecurityClient } from "../context";
import { reportedProviders } from "./reported";

/** The query key of the agents' reports. */
export const REPORTED_KEY = ["agents", "captcha"] as const;

/** How often the reports are read again, ms. */
const REFRESH_MS = 30_000;

/**
 * The providers the agents report, `service`'s alone when it is given;
 * nothing is read while `enabled` is false.
 */
export function useReportedProviders(enabled: boolean, service?: string) {
  const { client } = useSecurityClient();
  const query = useQuery({
    queryKey: REPORTED_KEY,
    enabled,
    refetchInterval: REFRESH_MS,
    queryFn: async ({ signal }) =>
      await dataOf(client.get("/agents", { query: { limit: 200 }, signal })),
  });
  return {
    query,
    providers:
      query.data === undefined
        ? undefined
        : reportedProviders(query.data.items, service),
  };
}
