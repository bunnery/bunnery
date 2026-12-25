/**
 * Who did something, by name: `<OperatorName id realActor />`, from
 * `useOperatorName` (`./operatorNames`), else the id. Only the screens that
 * show who acted import it, so it stays out of the first load.
 */
import type { RealActor } from "./actor";
import { useState } from "react";
import { actorLabel } from "./actor";
import { useOperatorName } from "./operatorNames";

/** Props of {@link OperatorName}. */
export interface OperatorNameProps {
  /** The operator's id. */
  readonly id: string;
  /** Who acted on their behalf, as recorded; named by lookup when no name was recorded. */
  readonly realActor?: RealActor | null;
  /** Whether `id` is an operator's, to be looked up. Default `true`: `false` for `system`, an agent or `break-glass`. */
  readonly lookup?: boolean;
}

/** An operator by name ("B (by X)" when someone acted for them), else by id; the id on hover. */
export function OperatorName({
  id,
  realActor = null,
  lookup = true,
}: OperatorNameProps) {
  const name = useOperatorName(lookup ? id : null);
  const realName = useOperatorName(
    realActor === null || realActor.name !== undefined ? null : realActor.id,
  );
  // A name that arrives after the id was shown fades in; one already known
  // (from the cache) is there from the first frame.
  const [shownFirst] = useState(name);
  const real: RealActor | null =
    realActor === null
      ? null
      : realActor.name !== undefined || realName === null
        ? realActor
        : { id: realActor.id, name: realName };
  return (
    <span
      className="operator-name"
      title={id}
      data-enter={shownFirst === null && name !== null ? "" : undefined}
    >
      {actorLabel(name ?? id, real)}
    </span>
  );
}
