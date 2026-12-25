/** The decision-latency histogram's reading (PR-U2). */
import { getText } from "../../kit/i18n";
import { SERVICES_ROUTES_TEXT } from "./panels/servicesRoutesText";

/** The p95 of a latency histogram (`le` bucket edges, ms, `+Inf` last), as text. */
export function p95(buckets: ReadonlyMap<string, number>): string {
  const t = getText(SERVICES_ROUTES_TEXT);
  const edges = [...buckets]
    .map(([le, count]) => ({
      le,
      edge: le === "+Inf" ? Infinity : Number(le),
      count,
    }))
    .filter((bucket) => !Number.isNaN(bucket.edge))
    .sort((a, b) => a.edge - b.edge);
  const total = edges.reduce((sum, bucket) => sum + bucket.count, 0);
  if (total === 0) return t("latencyNone");
  let seen = 0;
  for (const bucket of edges) {
    seen += bucket.count;
    if (seen >= total * 0.95)
      return bucket.edge === Infinity
        ? t("latencyOver")
        : t("latencyAtMost", { edge: bucket.le });
  }
  return t("latencyNone");
}
