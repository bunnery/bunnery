/**
 * The service page's CAPTCHA providers: each provider the service's agents
 * report (its code's `captchaProviders()`), its breaker across the
 * reporting processes (the worst state, and the count in each when they
 * differ), its unavailable answers in a row, its last error and when, and
 * how many agents report it. Shown with `agents:read` on global; read
 * again every 30 seconds. No site key or secret is ever reported.
 */
import { Card } from "../../../kit/components/Card";
import { Table } from "../../../kit/components/Table";
import { useFormat, useText } from "../../../kit/i18n/context";
import { StateBadge } from "../../captcha/StateBadge";
import { CAPTCHA_STATUS_TEXT } from "../../captcha/text";
import { useReportedProviders } from "../../captcha/useReported";
import { ErrorView } from "../../components/ErrorView";

/** Props of {@link ServiceCaptcha}. */
export interface ServiceCaptchaProps {
  /** The service's id. */
  service: string;
}

/** See the module's description. */
export function ServiceCaptcha({ service }: ServiceCaptchaProps) {
  const t = useText(CAPTCHA_STATUS_TEXT);
  const format = useFormat();
  const { query, providers } = useReportedProviders(true, service);
  return (
    <Card title={t("serviceTitle")}>
      <div
        className="service-captcha"
        data-testid="service-captcha"
      >
        <p className="muted">{t("serviceIntro")}</p>
        {query.isPending ? (
          <div
            className="service-captcha-skeleton"
            aria-busy="true"
            aria-label={t("serviceLoading")}
            data-testid="service-captcha-loading"
          >
            {[0, 1].map((i) => (
              <span
                key={i}
                className="skeleton skeleton-line skeleton-line--wide"
              />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorView
            title={t("serviceError")}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : providers === undefined || providers.length === 0 ? (
          <p data-testid="service-captcha-none">{t("serviceNone")}</p>
        ) : (
          <Table
            label={t("serviceTable")}
            testId="service-captcha-table"
          >
            <thead>
              <tr>
                <th scope="col">{t("colProvider")}</th>
                <th scope="col">{t("colKind")}</th>
                <th scope="col">{t("colState")}</th>
                <th scope="col">{t("colFailures")}</th>
                <th scope="col">{t("colLastError")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colAgents")}
                </th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => {
                const mixed =
                  [p.states.up, p.states.trial, p.states.down].filter(
                    (n) => n > 0,
                  ).length > 1;
                return (
                  <tr
                    key={p.provider}
                    data-testid={`service-captcha-${p.provider}`}
                  >
                    <td>
                      <code>{p.provider}</code>
                    </td>
                    <td>
                      <code>{p.kind}</code>
                    </td>
                    <td>
                      <StateBadge state={p.state} />
                      {p.state === "down" && p.downUntil !== null ? (
                        <>
                          {" "}
                          <span className="muted">
                            {t("downUntil", {
                              time: format.time(p.downUntil, "medium"),
                            })}
                          </span>
                        </>
                      ) : null}
                      {mixed ? (
                        <div
                          className="muted"
                          data-testid={`service-captcha-mixed-${p.provider}`}
                        >
                          {t("mixedStates", {
                            down: p.states.down,
                            trial: p.states.trial,
                            up: p.states.up,
                          })}
                        </div>
                      ) : null}
                    </td>
                    <td>{format.number(p.failures)}</td>
                    <td data-testid={`service-captcha-error-${p.provider}`}>
                      {p.lastUnavailableAt === null
                        ? t("noError")
                        : t("lastErrorAt", {
                            error: p.lastError ?? "unavailable",
                            time: format.dateTime(p.lastUnavailableAt),
                          })}
                    </td>
                    <td>{format.number(p.agents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>
    </Card>
  );
}
