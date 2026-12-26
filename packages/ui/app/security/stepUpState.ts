/**
 * The step-up prompt the notice shows, and who is watching it: apart from
 * `stepUp.ts` so the first load can watch it (the notice loads its code on
 * demand) without carrying the step-up itself, which only screens that
 * change something start; and the message the step-up page posts, which
 * that page's own chunk reads.
 */
import type { StepUpPrompt } from "./stepUp";

/** The message the host's step-up page posts to the opener: the kit's. */
export { STEP_UP_MESSAGE_TYPE } from "../kit/stepUp/message";

/** The step-up the notice shows, or `null`. */
let current: StepUpPrompt | null = null;

/** The notices watching {@link current}. */
const watchers = new Set<() => void>();

/** Sets the prompt and tells the notices. */
export function publish(prompt: StepUpPrompt | null): void {
  current = prompt;
  for (const watcher of [...watchers]) watcher();
}

/** Whether a notice is watching: a step-up whose popup ended without `ok` waits for the user only then. */
export function watched(): boolean {
  return watchers.size > 0;
}

/** The current step-up prompt, for `useSyncExternalStore`. */
export function stepUpPrompt(): StepUpPrompt | null {
  return current;
}

/**
 * Watches the step-up prompt; returns the unsubscribe. A watcher is what
 * lets a step-up whose popup ended without `ok` wait for the user.
 */
export function watchStepUp(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}
