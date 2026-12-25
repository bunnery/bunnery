/** The add-flow dialog's text, in a module only that dialog (an on-demand chunk) and its form reach. */
import { defineMessages } from "../../../kit/i18n";

/** The add-flow dialog's messages, and its form's checks. */
export const ADD_FLOW_TEXT = defineMessages("jobs.addFlow", {
  /** The dialog's title; `queue` is shown as code. */
  title: "Add a flow to <code>{queue}</code>",
  /** The dialog's description. */
  description:
    "A flow is a job and the jobs it waits on: they are added first, and it runs once they have all completed.",
  /** The button closing the dialog once the result is shown. */
  done: "Done",
  /** The submit button. */
  submit: "Add flow",
  /** The empty state's title when no name may be added. */
  nothingTitle: "No flow can be added here",
  /** The count when the flow is full; `count` and `max` are numbers of jobs. */
  countFull: "{count} of {max} jobs: the most one flow may hold.",
  /** The count below the limit; `count` and `max` are numbers of jobs, `depth` the most levels. */
  count: "{count} of {max} jobs, nested at most {depth} levels.",
  /** The tree's name, read by screen readers. */
  tree: "Flow",
  /** The top job's name. */
  topJob: "Top job",
  /** A child's name; `path` is its position, as `1.2` for the second child of the first child. */
  child: "Child {path}",
  /** A child list's name, read by screen readers; `label` is the job's name, as "Child 1". */
  waitsOn: "Jobs {label} waits on",
  /** The top job's queue; `queue` is shown as code. */
  queueOf: "Queue: <code>{queue}</code>",
  /** A node's queue when the caller may not add jobs there; `queue` is its name. */
  queueRefused:
    "You may not add jobs to “{queue}”: the API will refuse this flow.",
  /** The checkbox letting the parent carry on. */
  ignoreFailure: "Parent carries on if this fails",
  /** The ignore-failure checkbox's hint. */
  ignoreFailureHint:
    "Its failure is recorded for the parent to read, instead of failing it.",
  /** A node's options button; the hidden part names the node for screen readers, `label` being its name. */
  options: "Options<hidden> of {label}</hidden>",
  /** A node's add-child button; the hidden part names the node for screen readers, `label` being its name. */
  addChild: "Add child<hidden> to {label}</hidden>",
  /** A node's remove button; the hidden part names the node for screen readers, `label` being its name. */
  remove: "Remove<hidden> {label}</hidden>",
  /** The queue field's label. */
  queue: "Queue",
  /** The queue field's hint when queues cannot be listed; `queue` is the parent's queue. */
  queueHint: "Leave empty for its parent's, {queue}.",
  /** The queue field's example. */
  queuePlaceholder: "e.g. emails",
  /** The queue select's prompt, read by screen readers. */
  chooseQueue: "Choose a queue",
  /** The queue select's option for the parent's queue; `queue` is its name. */
  parentQueue: "Its parent's ({queue})",
  /** The queue select's option for typing a queue. */
  otherQueue: "Another queue…",
  /** The free-text queue field's label. */
  anotherQueue: "Another queue",
  /** The free-text queue field's hint. */
  anotherQueueHint: "A queue need not exist yet. Leave empty for its parent's.",
  /** The result after the flow was added; `count` is the jobs added, `name` and `id` the top job's, linked. */
  added:
    "Added {count, plural, one {# job} other {# jobs}}. The top job, <link>{name} ({id})</link>, runs once the jobs it waits on have completed.",
  /** Where an added job went; `queue` and `id` are shown as code. */
  addedIn: "in <code>{queue}</code>, id <code>{id}</code>",
  /** The result when the top job already existed; `name` and `id` are its, linked. */
  existed:
    "The top job already existed, so nothing was added: <link>view {name} ({id})</link>.",
  /** Why no child can be added: the flow is full; `max` is the most jobs. */
  blockedFull: "The flow holds {max} jobs, the most the API accepts.",
  /** Why no child can be added: the job is too deep; `level` is its level, `max` the most levels. */
  blockedDeep:
    "This job is at level {level}; a flow nests at most {max} levels.",
  /** A child's queue error when it is too long; `max` is the most characters. */
  queueTooLong: "At most {max} characters.",
  /** A child's queue error when it holds other characters. */
  queueInvalid: "Letters, digits, “_”, “.” and “-” only, and not “.” or “..”.",
  /** The top job's error when it is set to let its parent carry on. */
  topIgnoreFailure: "The top job has no parent to carry on without it.",
  /** The error on the first job past the limit; `max` is the most jobs. */
  tooMany: "A flow may hold at most {max} jobs.",
  /** The error on the first job too deep; `max` is the most levels. */
  tooDeep: "A flow may nest at most {max} levels.",
  /** The job id's error when another job has it too; `id` is the queue and id, as `queue:id`. */
  duplicateId: "Another job of this flow has the same queue and id ({id}).",
  /** A node's queue error when the queue does not exist; `queue` is its name. */
  queueNotFound: "The API does not manage a queue named “{queue}”.",
  /** A node's queue error when the caller must sign in; `queue` is its name. */
  queueSignIn: "Sign in to add jobs to “{queue}”.",
  /** A node's queue error when the caller may not add there; `queue` is its name. */
  queueForbidden: "You may not add jobs to “{queue}”.",
});
