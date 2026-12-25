/**
 * Who acted, for people: an operator, and the person acting on their behalf
 * when there was one (`realActor`: an admin impersonating them, a support
 * tool). The API records both on approvals (`authorRealActor`,
 * `decidedByRealActor`), on audit entries (`entry.actor.realActor`) and in
 * `GET /operators/me`; the screens show them as "B (by X)".
 */
import { defineMessages, getText } from "../../kit/i18n";

/** How an operator and the person acting for them read. */
export const ACTOR_TEXT = defineMessages("security.actor", {
  /** An operator with the person acting on their behalf; `operator` and `realActor` are their names. */
  byRealActor: "{operator} (by {realActor})",
});

/** The person acting on an operator's behalf. */
export interface RealActor {
  /** Their id. */
  readonly id: string;
  /** Their name, when the host gave one. */
  readonly name?: string;
}

/** A person's name for people: their name, else their id. */
export function personName(person: RealActor): string {
  return person.name ?? person.id;
}

/**
 * An operator's id for people. The API names only the signed-in operator
 * (`GET /operators/me`), so their name, or their email when the host gave
 * no name, stands for their id; anyone else is shown by id.
 */
export function operatorName(
  id: string,
  me: { readonly id: string; readonly name: string | null },
): string {
  return id === me.id ? (me.name ?? id) : id;
}

/** `operator`, with "(by X)" when `realActor` acted for them. */
export function actorLabel(
  operator: string,
  realActor: RealActor | null | undefined,
): string {
  return realActor === null || realActor === undefined
    ? operator
    : getText(ACTOR_TEXT)("byRealActor", {
        operator,
        realActor: personName(realActor),
      });
}

/** The real actor an audit entry's hashed body records (`entry.actor.realActor`), or `null`. */
export function realActorOf(entry: Record<string, unknown>): RealActor | null {
  const actor = entry.actor;
  if (typeof actor !== "object" || actor === null) return null;
  const real = (actor as { realActor?: unknown }).realActor;
  if (typeof real !== "object" || real === null) return null;
  const { id, name } = real as { id?: unknown; name?: unknown };
  if (typeof id !== "string") return null;
  return typeof name === "string" ? { id, name } : { id };
}
