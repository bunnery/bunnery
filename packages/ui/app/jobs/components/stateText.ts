/**
 * The job states' names, the one place a state's label is spelled. `failed`
 * reads **"Retrying"**: in @bunnery/jobs it is a job that failed an attempt
 * and waits for its retry (one that exhausts its attempts goes to `dead`),
 * so "Failed" misled. Only the label: the value stays `failed` in every
 * request, URL, query key, class name and test id.
 */
import type { JobState } from "../api/contract";
import type { Text } from "../../kit/i18n";
import { defineMessages } from "../../kit/i18n";

/** The job states' messages. */
export const STATE_TEXT = defineMessages("jobs.state", {
  /** The `waiting` state's name. */
  waiting: "Waiting",
  /** The `delayed` state's name. */
  delayed: "Delayed",
  /** The `active` state's name. */
  active: "Active",
  /** The `completed` state's name. */
  completed: "Completed",
  /** The `failed` state's name: a job that failed an attempt and waits to retry. */
  failed: "Retrying",
  /** The `dead` state's name: a job that gave up. */
  dead: "Dead",
  /** The `waiting-children` state's name. */
  waitingChildren: "Waiting children",
  /** The `failed` state's hover text, telling someone hunting for "failed" jobs where they are. */
  failedHint:
    "Failed an attempt, waiting to retry (the API calls this state failed). Jobs that gave up are under Dead.",
});

/** The state text, as a screen reads it with `useText(STATE_TEXT)`. */
export type StateText = Text<typeof STATE_TEXT.messages>;

/** Each state's message key. */
const STATE_KEYS = {
  waiting: "waiting",
  delayed: "delayed",
  active: "active",
  completed: "completed",
  failed: "failed",
  dead: "dead",
  "waiting-children": "waitingChildren",
} as const satisfies Readonly<
  Record<JobState, keyof typeof STATE_TEXT.messages>
>;

/** A state's name, e.g. "Retrying" for `failed`. */
export function stateLabel(t: StateText, state: JobState): string {
  return t(STATE_KEYS[state]);
}

/**
 * A short explanation of a state whose name alone could mislead, for a
 * tooltip (the state badge's and the state tab's `title`); `undefined` for
 * the rest.
 */
export function stateHint(t: StateText, state: JobState): string | undefined {
  return state === "failed" ? t("failedHint") : undefined;
}
