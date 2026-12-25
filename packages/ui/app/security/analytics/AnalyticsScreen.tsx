/**
 * The analytics page (ui.md §7, PR-U2), the security UI's landing: the
 * scope's panels over a range picked in the URL (`?range=`), each a lazy
 * chunk in its own error boundary, each shown only with its read
 * permission (account subjects per event, never a sample: the server's
 * rules, CP5 and PR-AN). A range ending now refreshes as it goes.
 *
 * Laid out on the kit's twelve columns (layout PR 5a): the headline's
 * figures as a strip, then from 1600px Traffic (8) beside Outcome mix (4)
 * and Top offenders (8) beside the Activity feed (4) (under 1600px the wide
 * two take the row and the narrow two pair up), the other panels in pairs
 * (6/6), and the agents' panel across the row, where its table fits.
 */
import type { ReactNode } from "react";
import { PageHeader } from "../../kit/components/PageHeader";
import { useText } from "../../kit/i18n";
import { ScreenErrorBoundary } from "../components/ScreenErrorBoundary";
import { useCan, useGlobalCanFn } from "../meta/hooks";
import { scopeLabel } from "../scope/scope";
import { AnalyticsViewContext } from "./context";
import {
  ActivityFeedPanel,
  AgentHealthPanel,
  BanTimelinePanel,
  CaptchaPanel,
  CredentialStuffingPanel,
  GeographyPanel,
  HeadlinePanel,
  IntelSourcesPanel,
  OutcomeMixPanel,
  PatternsPanel,
  RuleHitsPanel,
  ServicesRoutesPanel,
  TopOffendersPanel,
  TrafficPanel,
} from "./lazy";
import { ANALYTICS_RANGE } from "./range";
import { RangeSegments } from "./RangeSegments";
import { ANALYTICS_TEXT } from "./text";
import { useRange } from "./useRange";

/** Props of {@link AnalyticsScreen}. */
export interface AnalyticsScreenProps {
  /** The scope on screen. */
  scope: string;
}

/** See the module's description. */
export function AnalyticsScreen({ scope }: AnalyticsScreenProps) {
  const t = useText(ANALYTICS_TEXT);
  const { range, setRange } = useRange();
  const canBans = useCan("bans:read");
  const canAccounts = useCan("events:read");
  const canBan = useCan("bans:write");
  const canAllow = useCan("policy:draft");
  const canAgents = useGlobalCanFn()("agents:read");
  const key = `${scope}|${ANALYTICS_RANGE.writeRange(range) ?? ""}`;
  const boxed = (node: ReactNode, span?: 4 | 6 | 8) => (
    <div className={span === undefined ? undefined : `span-${span}`}>
      <ScreenErrorBoundary resetKey={key}>{node}</ScreenErrorBoundary>
    </div>
  );
  return (
    <div
      className="screen analytics"
      data-testid="analytics"
    >
      <PageHeader
        title={t("title", { scope: scopeLabel(scope) })}
        actions={
          <RangeSegments
            range={range}
            onChange={setRange}
          />
        }
      />
      <AnalyticsViewContext value={{ scope, range }}>
        <ScreenErrorBoundary resetKey={key}>
          <HeadlinePanel canBans={canBans} />
        </ScreenErrorBoundary>
        <div className="analytics-grid grid-12">
          {boxed(<TrafficPanel />, 8)}
          {boxed(<OutcomeMixPanel />, 4)}
          {boxed(
            <TopOffendersPanel
              canAccounts={canAccounts}
              canBans={canBans}
              canBan={canBan}
              canAllow={canAllow}
            />,
            8,
          )}
          {boxed(<ActivityFeedPanel />, 4)}
          {boxed(<RuleHitsPanel />, 6)}
          {boxed(<ServicesRoutesPanel />, 6)}
          {boxed(<GeographyPanel />, 6)}
          {canBans ? boxed(<BanTimelinePanel />, 6) : null}
          {boxed(<CredentialStuffingPanel />, 6)}
          {boxed(<PatternsPanel />, 6)}
          {boxed(<CaptchaPanel />, 6)}
          {canAgents ? boxed(<AgentHealthPanel />) : null}
          {canAgents ? boxed(<IntelSourcesPanel />, 6) : null}
        </div>
      </AnalyticsViewContext>
    </div>
  );
}
