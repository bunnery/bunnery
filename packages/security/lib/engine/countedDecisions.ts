/**
 * Which decisions were made for a request one of the engine's limits
 * counted: what `requestSecurity()` reports as `counted`. A request under
 * its limits leaves no hit on its decision, so the decision alone does not
 * say. Kept beside the decision rather than on it, so what is stored, sent
 * and compared of a decision stays the same.
 */
import type { Decision } from "./decision";

/** The decisions of counted requests. */
const COUNTED = new WeakSet<Decision>();

/** Records that a limit counted the request `decision` was made for. */
export function markCounted(decision: Decision): void {
  COUNTED.add(decision);
}

/** Whether a limit counted the request `decision` was made for. */
export function wasCounted(decision: Decision | undefined): boolean {
  return decision !== undefined && COUNTED.has(decision);
}
