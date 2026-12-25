/**
 * A message's empty tag that renders an operator by name
 * (`<OperatorName>`), for a message that puts the operator where its
 * language puts them. Kept apart from the component, so the component's
 * module exports components only.
 */
import type { RealActor } from "./actor";
import { OperatorName } from "./OperatorName";

/**
 * A message's empty tag rendering {@link OperatorName}: `t.rich("atBy", {
 * actor: operatorTag(ban.createdBy) })` for a message such as
 * `"{at} by <actor></actor>"`, so the name sits where the language puts it.
 */
export function operatorTag(id: string, realActor: RealActor | null = null) {
  return function OperatorTag() {
    return (
      <OperatorName
        id={id}
        realActor={realActor}
      />
    );
  };
}
