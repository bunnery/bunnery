/**
 * The claim gate: how many more attempts a worker's target can take right
 * now, for a target whose capacity is not the worker's own concurrency.
 *
 * A reversed remote worker runs its attempts on executors that dial in, and
 * can take only as many as they have free. Without the gate it would claim
 * up to its concurrency (at least one, which the setter clamps to) with no
 * executor connected, and sit on the leases until one arrived. With it, a
 * worker claims `min(concurrency, active + capacity())` and sleeps while that
 * is reached, until the gate's `watch` wakes it.
 *
 * Internal: a target carries it under {@link CLAIM_GATE}, which no public
 * type names. Every other target has none and claims as before.
 */

/** The key a target carries its {@link ClaimGate} under. */
export const CLAIM_GATE: unique symbol = Symbol.for("@bunnery/jobs.claimGate");

/** A target's capacity, as the claim loop reads it. */
export interface ClaimGate {
  /**
   * How many more attempts the target can take now, beyond those the worker
   * already runs on it. `0` claims nothing. Read once per claim pass; a
   * fraction is rounded down and a negative value is `0`.
   */
  capacity: () => number;
  /**
   * Calls `wake` whenever the capacity may have risen (an executor connected,
   * or one freed a slot), so a waiting loop claims at once. Returns the
   * function that stops it.
   */
  watch: (wake: () => void) => () => void;
}

/** The gate `target` carries, if it carries one. */
export function claimGateOf<TTarget>(target: TTarget): ClaimGate | undefined {
  if (
    typeof target !== "object" ||
    target === null ||
    !(CLAIM_GATE in target)
  ) {
    return undefined;
  }
  const gate = target[CLAIM_GATE];
  return isClaimGate(gate) ? gate : undefined;
}

/** Whether a value carried under {@link CLAIM_GATE} has a gate's two functions. */
function isClaimGate(gate: unknown): gate is ClaimGate {
  return (
    typeof gate === "object" &&
    gate !== null &&
    "capacity" in gate &&
    typeof gate.capacity === "function" &&
    "watch" in gate &&
    typeof gate.watch === "function"
  );
}
