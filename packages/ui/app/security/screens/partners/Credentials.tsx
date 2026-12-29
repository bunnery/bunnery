/**
 * A client's credentials of one kind, with when each is live: a timeline
 * across the top, each credential a bar and today a line through them, so
 * a rotation's overlap reads at a glance (the old credential's bar ending
 * where the new one's already runs), then the table of key ids, dates,
 * last use and state, with a revoke per row when the operator may.
 */
import type { CredentialState, CredentialView } from "./partnerModel";
import type { ReactNode } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { Table } from "../../../kit/components/Table";
import { useText } from "../../../kit/i18n/context";
import { timelineOf } from "./partnerModel";
import { PARTNERS_CLIENT_TEXT } from "./text";

/** Props of {@link Credentials}. */
export interface CredentialsProps {
  /** The card's title. */
  title: string;
  /** The credentials. */
  credentials: readonly CredentialView[];
  /** The time the states are read at. */
  now: number;
  /** The card's actions (issue, register). */
  actions?: ReactNode;
  /** Revokes one, when the operator may and more than one is left. */
  onRevoke?: (keyId: string) => void;
  /** The card's `data-testid`. */
  testId: string;
}

/** Each state's badge tone. */
const TONE = {
  live: "success",
  upcoming: "info",
  ended: "neutral",
  unreadable: "danger",
} as const satisfies Record<CredentialState, string>;

/** A date, short. */
function day(at: number): string {
  return new Date(at).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** See the module's description. */
export function Credentials({
  title,
  credentials,
  now,
  actions,
  onRevoke,
  testId,
}: CredentialsProps) {
  const t = useText(PARTNERS_CLIENT_TEXT);
  const timeline = timelineOf(credentials, now);
  const live = credentials.filter(
    (credential) =>
      credential.unreadable ||
      credential.notAfter === undefined ||
      credential.notAfter > now,
  ).length;
  return (
    <Card
      title={title}
      {...(actions === undefined ? {} : { actions })}
    >
      <div data-testid={testId}>
        <svg
          className="partner-timeline"
          viewBox={`0 0 100 ${credentials.length * 8 + 4}`}
          // 20 px a row, whatever the width: the bars keep their thickness.
          height={credentials.length * 20 + 10}
          preserveAspectRatio="none"
          role="img"
          aria-label={t("timeline")}
          data-testid="partner-timeline"
        >
          {timeline.bars.map((bar, index) => (
            <g key={bar.keyId}>
              {bar.knownFrom > bar.from ? (
                // Before it is known to be live: a start the API does not record.
                <rect
                  className="partner-timeline-before"
                  data-state={bar.state}
                  x={bar.from * 100}
                  y={index * 8 + 3}
                  width={(bar.knownFrom - bar.from) * 100}
                  height={4}
                  rx={1}
                >
                  <title>{bar.keyId}</title>
                </rect>
              ) : null}
              <rect
                className="partner-timeline-bar"
                data-state={bar.state}
                data-open={bar.open ? "" : undefined}
                x={bar.knownFrom * 100}
                y={index * 8 + 3}
                width={Math.max(0.6, (bar.to - bar.knownFrom) * 100)}
                height={4}
                rx={1}
              >
                <title>{bar.keyId}</title>
              </rect>
            </g>
          ))}
          <line
            className="partner-timeline-now"
            x1={timeline.now * 100}
            x2={timeline.now * 100}
            y1={0}
            y2={credentials.length * 8 + 4}
            vectorEffect="non-scaling-stroke"
          >
            <title>{t("now")}</title>
          </line>
        </svg>
        <div
          className="partner-timeline-scale"
          aria-hidden="true"
        >
          <span>{day(timeline.start)}</span>
          <span>{t("scaleToday")}</span>
          <span>{day(timeline.end)}</span>
        </div>
        <Table label={title}>
          <thead>
            <tr>
              <th scope="col">{t("colKey")}</th>
              <th scope="col">{t("colLive")}</th>
              <th
                scope="col"
                data-priority="2"
              >
                {t("colLastUsed")}
              </th>
              <th scope="col">{t("colState")}</th>
              {onRevoke === undefined ? null : (
                <th
                  scope="col"
                  data-label=""
                >
                  <span className="visually-hidden">{t("revoke")}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {credentials.map((credential, index) => {
              const state = timeline.bars[index]!.state;
              return (
                <tr
                  key={credential.keyId}
                  data-testid="partner-credential"
                >
                  <td>
                    <code>{credential.keyId}</code>
                  </td>
                  <td>
                    {credential.notBefore === undefined &&
                    credential.notAfter === undefined
                      ? t("always")
                      : credential.notBefore === undefined
                        ? t("until", { to: day(credential.notAfter!) })
                        : credential.notAfter === undefined
                          ? t("from", { from: day(credential.notBefore) })
                          : t("range", {
                              from: day(credential.notBefore),
                              to: day(credential.notAfter),
                            })}
                  </td>
                  <td data-testid="partner-credential-last-used">
                    {credential.lastUsedAt === undefined ? (
                      <span className="muted">{t("notUsed")}</span>
                    ) : (
                      <time
                        dateTime={new Date(credential.lastUsedAt).toISOString()}
                      >
                        {new Date(credential.lastUsedAt).toLocaleString()}
                      </time>
                    )}
                  </td>
                  <td>
                    <Badge tone={TONE[state]}>{t(state)}</Badge>
                  </td>
                  {onRevoke === undefined ? null : (
                    <td>
                      {live > 1 && state !== "ended" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid="partner-revoke"
                          onClick={() => onRevoke(credential.keyId)}
                        >
                          {t("revoke")}
                        </Button>
                      ) : null}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}
