/**
 * A draft's effect on each service under its scope (PR-U4F, ui.md §3):
 * `GET /policies/:scope/draft/effect` — each service's effective policy as
 * published against with the draft in its place, as their differences, for
 * the services the operator may read (at most 200; the rest counted). A
 * service the draft would not compile for says why; one it leaves
 * unchanged says so; the services skipped are named with the reason. It
 * shares the impact estimate's per-operator budget: a `429` shows as a
 * notice with **Try again**, not as an error, and is never retried by
 * itself (each try spends the budget).
 */
import type { JsonValue } from "@bunnery/contract";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../../kit/components/Button";
import { ProblemBanner } from "../../components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { useSecurityClient } from "../../context";
import { scopeLabel } from "../../scope/scope";
import { listsKeys } from "../lists/policy";
import { POLICY_CHANGES_TEXT } from "./changesText";
import { DRAFT_EFFECT_TEXT } from "./text";

/** Props of {@link DraftEffect}. */
export interface DraftEffectProps {
  /** The draft's scope. */
  scope: string;
  /** The draft's revision (a new one reads again). */
  revision: number;
}

/** A value in a change, for people. */
function shown(value: JsonValue | undefined): string {
  return JSON.stringify(value);
}

/** See the module's description. */
export function DraftEffect({ scope, revision }: DraftEffectProps) {
  const { client } = useSecurityClient();
  const t = useText(DRAFT_EFFECT_TEXT);
  const tc = useText(POLICY_CHANGES_TEXT);
  const effect = useQuery({
    queryKey: [...listsKeys.all(scope), "draft-effect", revision],
    // Each try spends the operator's estimate budget: no retry by itself.
    retry: false,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/policies/:scope/draft/effect", {
          params: { scope },
          signal,
        }),
      ),
  });
  if (effect.isError && isApiError(effect.error) && effect.error.status === 429)
    return (
      <div
        className="notice"
        role="status"
        data-testid="draft-effect-limited"
      >
        <p>{t("limited")}</p>
        <Button
          size="sm"
          data-testid="draft-effect-retry"
          onClick={() => void effect.refetch()}
        >
          {t("retry")}
        </Button>
      </div>
    );
  if (effect.isError)
    return (
      <ProblemBanner
        error={effect.error}
        title={t("failed")}
      />
    );
  if (effect.data === undefined) return <Spinner label={t("loading")} />;
  const { services, skipped, notCompared } = effect.data;
  const changed = services.filter(
    (s) => s.changes.length > 0 || s.error !== undefined,
  );
  return (
    <div
      className="policy-effect"
      data-testid="draft-effect"
    >
      <p data-testid="draft-effect-summary">
        {t("summary", {
          services: services.length,
          changed: changed.length,
        })}
      </p>
      {changed.map((service) => (
        <details
          key={service.service}
          data-testid={`draft-effect-${service.service}`}
          open={changed.length <= 3}
        >
          <summary>
            {service.error === undefined
              ? t("serviceChanges", {
                  service: scopeLabel(`service:${service.service}`),
                  count: service.changes.length + service.more,
                })
              : t("serviceBroken", {
                  service: scopeLabel(`service:${service.service}`),
                })}
          </summary>
          {service.error === undefined ? (
            <ul className="policy-changes">
              {service.changes.map((change) => (
                <li
                  key={change.path}
                  data-testid="draft-effect-change"
                >
                  <code>{change.path}</code>:{" "}
                  {change.before === undefined
                    ? tc("added", { value: shown(change.after) })
                    : change.after === undefined
                      ? tc("removed", { value: shown(change.before) })
                      : tc("changed", {
                          before: shown(change.before),
                          after: shown(change.after),
                        })}
                </li>
              ))}
              {service.more > 0 ? (
                <li className="muted">{t("more", { count: service.more })}</li>
              ) : null}
            </ul>
          ) : (
            <p
              className="field-error"
              data-testid="draft-effect-error"
            >
              {service.error}
            </p>
          )}
        </details>
      ))}
      {services.length > changed.length ? (
        <p className="muted">
          {t("unchanged", {
            services: services
              .filter((s) => !changed.includes(s))
              .map((s) => s.service)
              .join(", "),
          })}
        </p>
      ) : null}
      {skipped.length > 0 ? (
        <p
          className="muted"
          data-testid="draft-effect-skipped"
        >
          {t("skipped", {
            services: skipped
              .map((s) =>
                t("skippedItem", { service: s.service, reason: s.reason }),
              )
              .join(", "),
          })}
        </p>
      ) : null}
      {notCompared > 0 ? (
        <p
          className="muted"
          data-testid="draft-effect-not-compared"
        >
          {t("notCompared", { count: notCompared })}
        </p>
      ) : null}
    </div>
  );
}
