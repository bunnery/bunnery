/**
 * Top offenders (ui.md §7, PR-U2): the most refused subjects of a kind, the
 * address (or /64) by default; a user, username or API key (their keys)
 * with `events:read`. Each row: the refusals, an hourly sparkline (every
 * hour of the range, one with no refusal at 0, #933), an
 * address's highest offence score, whether a ban is in force, and links to
 * U3's ban and allow-list forms, pre-filled (their link contract, §17.37).
 */
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { Select } from "../../../kit/components/inputs";
import { Table } from "../../../kit/components/Table";
import { formatCount } from "../../../kit/charts/chart";
import { Sparkline } from "../../../kit/charts/Sparkline";
import { useFormat, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { useSecurityClient } from "../../context";
import type { BannableSubject } from "../../screens/events/prefill";
import { Subject } from "../../components/Subject";
import { SUBJECT_LABELS } from "../../components/subjects";
import { Link } from "../../router";
import { banFormPath, listFormPath } from "../../screens/events/prefill";
import { rangeBuckets, readScores, readSeries, readTop } from "../api";
import { useAnalyticsView } from "../context";
import { Panel } from "../Panel";
import { ANALYTICS_RANGE } from "../range";
import { ANALYTICS_KEY, usePanelQuery } from "../usePanelQuery";
import { TOP_OFFENDERS_TEXT } from "./topOffendersText";

/** A subject kind. */
type Kind = "ip" | "user" | "username" | "apiKey";

/** Props of {@link TopOffenders}. */
export interface TopOffendersProps {
  /** Whether the operator reads account subjects (`events:read`). */
  canAccounts: boolean;
  /** Whether the operator reads bans (the ban state). */
  canBans: boolean;
  /** Whether the operator may ban (`bans:write`): the ban link. */
  canBan: boolean;
  /** Whether the operator may draft list entries (`policy:draft`): the allow link. */
  canAllow: boolean;
}

/** U3's ban form's kind and parameter for a kind it takes (a username's key is not one). */
const BAN_PARAMS: Partial<
  Record<Kind, Pick<BannableSubject, "kind" | "param">>
> = {
  ip: { kind: "ip", param: "ip" },
  user: { kind: "user", param: "userHash" },
  apiKey: { kind: "apiKey", param: "apiKeyHash" },
};

/** See the module's description. */
export function TopOffenders({
  canAccounts,
  canBans,
  canBan,
  canAllow,
}: TopOffendersProps) {
  const t = useText(TOP_OFFENDERS_TEXT);
  const f = useFormat();
  const { client } = useSecurityClient();
  const { scope, range } = useAnalyticsView();
  const [kind, setKind] = useState<Kind>("ip");
  const top = usePanelQuery(
    "offenders.top",
    (c) => readTop(c, "top.refused", { kind }),
    {
      key: [kind],
      liveMs: 5_000,
    },
  );
  const scores = usePanelQuery("offenders.scores", (c) => readScores(c, 100), {
    enabled: kind === "ip",
    liveMs: 5_000,
  });
  const bans = usePanelQuery(
    "offenders.bans",
    async (c) =>
      await dataOf(
        c.client.get("/bans", {
          query: { scope: c.scope, active: true, limit: 200 },
          ...(c.signal === undefined ? {} : { signal: c.signal }),
        }),
      ),
    { enabled: canBans, liveMs: 5_000 },
  );
  const subjects = (top.data?.rows ?? []).map((row) => row.dims.subject ?? "");
  const sparks = useQueries({
    queries: subjects.map((subject) => ({
      queryKey: [
        ANALYTICS_KEY,
        scope,
        ANALYTICS_RANGE.writeRange(range) ?? "default",
        "offenders.spark",
        kind,
        subject,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readSeries(
          { client, scope, range, signal },
          "refused.hourly",
          { kind, subject },
          { tier: "hour" },
        ),
    })),
  });
  const kinds: Kind[] = canAccounts
    ? ["ip", "user", "username", "apiKey"]
    : ["ip"];
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-offenders"
      // A row holds a full IPv6 address, a sparkline, a score, the ban state
      // and two links: in one grid column it overflowed (PR-U4).
      states={[
        top,
        ...(kind === "ip" ? [scores] : []),
        ...(canBans ? [bans] : []),
      ]}
      actions={
        kinds.length > 1 ? (
          <Select
            alwaysSet
            aria-label={t("kindLabel")}
            value={kind}
            onChange={(value) => setKind(value)}
            options={kinds.map((value) => ({
              value,
              label: SUBJECT_LABELS[value],
            }))}
          />
        ) : null
      }
    >
      {() => {
        const rows = top.data!.rows;
        if (rows.length === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        const best = new Map(
          (scores.data?.rows ?? []).map((row) => [row.subject, row.score]),
        );
        const banned = new Set(
          (bans.data?.items ?? []).map(
            (ban) => `${ban.subject.type}\u0000${ban.subject.value}`,
          ),
        );
        const bannable = BAN_PARAMS[kind];
        return (
          <Table label={t("title")}>
            <thead>
              <tr>
                <th scope="col">{SUBJECT_LABELS[kind]}</th>
                <th scope="col">{t("refusedColumn")}</th>
                <th scope="col">{t("byHourColumn")}</th>
                {kind === "ip" ? <th scope="col">{t("scoreColumn")}</th> : null}
                {canBans ? <th scope="col">{t("banColumn")}</th> : null}
                <th scope="col">
                  <span className="visually-hidden">{t("actionsColumn")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const subject = row.dims.subject ?? "";
                const read = sparks[index];
                const hourly = new Map<number, number>();
                for (const point of read?.data?.points ?? [])
                  hourly.set(
                    point.at,
                    (hourly.get(point.at) ?? 0) + point.value,
                  );
                const spark =
                  read?.data === undefined
                    ? []
                    : rangeBuckets(
                        range,
                        "hour",
                        read.dataUpdatedAt,
                        hourly.keys(),
                      ).map((at) => hourly.get(at) ?? 0);
                return (
                  <tr key={subject}>
                    <td className="offenders-subject">
                      <Subject
                        kind={kind}
                        value={subject}
                      />
                    </td>
                    <td>{formatCount(row.value, f.locale)}</td>
                    <td>
                      <Sparkline
                        values={spark}
                        label={t("sparkLabel", { subject })}
                        variant="bars"
                      />
                    </td>
                    {kind === "ip" ? (
                      <td>
                        {best.has(subject)
                          ? f.number(best.get(subject)!)
                          : t("none")}
                      </td>
                    ) : null}
                    {canBans ? (
                      <td>
                        {banned.has(`${kind}\u0000${subject}`)
                          ? t("banned")
                          : t("none")}
                      </td>
                    ) : null}
                    <td className="row-actions">
                      {bannable !== undefined && canBan ? (
                        <Link
                          to={banFormPath(scope, {
                            ...bannable,
                            value: subject,
                          })}
                        >
                          {t("ban")}
                        </Link>
                      ) : null}
                      {kind === "ip" && canAllow ? (
                        <Link
                          to={`${listFormPath(scope, subject)}&action=allow`}
                        >
                          {t("allow")}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        );
      }}
    </Panel>
  );
}
