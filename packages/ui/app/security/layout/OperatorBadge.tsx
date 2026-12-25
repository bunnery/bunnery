/**
 * Who is signed in (`GET /operators/me`), in the header of every shell: the
 * operator's name, and while someone acts on their behalf (`realActor`: an
 * admin impersonating them, a support tool) who is at the keyboard,
 * "Ada (by Xavier)" (the user's decision, 2026-12-02). Every change is then
 * recorded with both, and neither may approve what the other asked.
 *
 * It shrinks before the header grows: a long name is cut with an ellipsis
 * and read whole in its title. During a break-glass session the
 * break-glass badge says who is acting, so this one steps aside.
 */
import { Badge } from "../../kit/components/Badge";
import { actorLabel, operatorName, personName } from "../components/actor";
import { useSecurityClient } from "../context";
import { useMe } from "../meta/me";
import { useText } from "../../kit/i18n";
import { LAYOUT_TEXT } from "./text";

/** See the module's description. */
export function OperatorBadge() {
  const me = useMe();
  const api = useSecurityClient();
  const t = useText(LAYOUT_TEXT);
  // Read on each render: ending the session resets the queries, so this
  // renders again with the operator who is signed in then.
  if (api.breakGlass.current() !== null) return null;
  const operator = operatorName(me.id, me);
  const realActor = me.realActor ?? null;
  const label = actorLabel(operator, realActor);
  return (
    <span
      className="operator-badge"
      data-testid="operator-badge"
    >
      <Badge
        tone={realActor === null ? "neutral" : "warning"}
        title={
          realActor === null
            ? t("signedInAs", { operator: label })
            : t("actingFor", { realActor: personName(realActor), operator })
        }
      >
        <span className="operator-badge-text">{label}</span>
      </Badge>
    </span>
  );
}
