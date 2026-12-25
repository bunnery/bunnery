/**
 * An impact estimate in a few lines (`POST /policies/:scope/impact`, and
 * an approval's, `POST /approvals/:id/impact`): how many stored events
 * were replayed on how many services, and each decision class that would
 * change, with its count.
 */
import type { Routes } from "../api/routes.gen";
import { useText } from "../../kit/i18n";
import { actionText } from "../actionText";
import { IMPACT_TEXT } from "./impactText";

/** The impact estimate's answer. */
export type ImpactDto =
  Routes["POST /policies/:scope/impact"]["responses"][200];

/** Props of {@link ImpactSummary}. */
export interface ImpactSummaryProps {
  /** The estimate. */
  impact: ImpactDto;
  /** Its test id. */
  testId: string;
  /** Its class. */
  className?: string;
}

/** See the module's description. */
export function ImpactSummary({
  impact,
  testId,
  className,
}: ImpactSummaryProps) {
  const t = useText(IMPACT_TEXT);
  const changed = impact.transitions.filter((item) => item.from !== item.to);
  return (
    <div
      {...(className === undefined ? {} : { className })}
      data-testid={testId}
    >
      <p>
        {t("replayed", {
          events: impact.events.read,
          services: impact.services.replayed.length,
        })}
      </p>
      {changed.length === 0 ? (
        <p>{t("noChange")}</p>
      ) : (
        <ul>
          {changed.map((item) => (
            <li key={`${item.from}-${item.to}`}>
              {t("transition", {
                count: item.count,
                from: actionText(item.from),
                to: actionText(item.to),
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
