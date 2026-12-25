/** The job screen's text: the screen, its actions, logs and flow, and the add-job, edit and fail dialogs. */
import { defineMessages } from "../../../kit/i18n";

/** The job screen's messages. */
export const JOB_TEXT = defineMessages("jobs.job", {
  /** The breadcrumb's first crumb, linking to the queues list. */
  queues: "Queues",
  /** The breadcrumb's name, read by screen readers. */
  breadcrumb: "Breadcrumb",
  /** The spinner while the job loads. */
  loading: "Loading the job",
  /** The error view's title when the job could not be loaded. */
  loadFailed: "Could not load the job",
  /** The banner's title when a refresh of the loaded job failed. */
  refreshFailed: "Could not refresh this job",
  /** The label before the job's id under its name. */
  id: "Id",
  /** The copy button's name beside the job's id. */
  copyId: "Copy job id",
  /** The side card's title. */
  summary: "Summary",
  /** The failure card's title, and the failure block's name. */
  failure: "Failure",
  /** The data card's title. */
  data: "Data",
  /** Shown in the data card when the API left the data out. */
  dataMissing: "Not included in this response.",
  /** The data tree's name, read by screen readers. */
  dataLabel: "Job data",
  /** The return value card's title, and its tree's name. */
  returnValue: "Return value",
  /** The options card's title. */
  options: "Options",
  /** The options tree's name, read by screen readers. */
  optionsLabel: "Job options",
  /** A summary row: the job's state. */
  state: "State",
  /** A summary row: the job's priority. */
  priority: "Priority",
  /** A summary row: the attempts made. */
  attempts: "Attempts",
  /** The attempts row's value; `made` and `max` are attempt counts. */
  attemptsValue: "{made, number} of {max, number}",
  /** A summary row: how many times the job stalled. */
  stalled: "Stalled",
  /** A summary row: when the job runs. */
  runAt: "Run at",
  /** A summary row: when the job was created. */
  created: "Created",
  /** A summary row: when the job was picked up. */
  processed: "Processed",
  /** A summary row: when the job finished. */
  finished: "Finished",
  /** A summary row: when the job's record expires. */
  expires: "Expires",
  /** A summary row: when the running attempt's lock expires. */
  lockExpires: "Lock expires",
  /** A summary row: the worker holding the running job. */
  heldBy: "Held by",
  /** A summary row: the worker that ran the last attempt. */
  processedBy: "Processed by",
  /** The processed-by row's value when no worker was recorded. */
  noWorker: "No worker recorded",
  /** The processed-by row's hint when a worker was recorded. */
  processedByHint:
    "The worker that ran the last attempt; earlier attempts are not recorded.",
  /** The processed-by row's hint when no worker was recorded. */
  processedByNoneHint:
    "The job was never claimed, or was claimed before this backend recorded who ran a job.",
  /** A summary row: the repeat key of a repeating job. */
  repeatKey: "Repeat key",
  /** A summary row: the job's progress, and its bar's name. */
  progress: "Progress",
  /** The progress bar's value; `value` is the number already formatted. */
  progressValue: "{value}%",
  /** The worker's incarnation id after its key; `id` is the id, shown as code. */
  incarnation: "incarnation <code>{id}</code>",
  /** The worker's id when it has no key; `id` is the id, shown as code. */
  worker: "worker <code>{id}</code>",
  /** Where the worker ran: its process id. */
  pid: "pid {pid}",
  /** Where the worker ran: its host and process id. */
  hostPid: "{host}, pid {pid}",
  /** The failure history section's summary. */
  history: "Failure history (newest first)",
  /** The spinner while the failure history loads. */
  historyLoading: "Loading the failure history",
  /** The banner's title when the failure history could not be loaded. */
  historyFailed: "Could not load the failure history",
  /** Shown when no failures were kept. */
  historyEmpty: "No failures were kept for this job.",
  /** The newest failure's name in the history. */
  newestFailure: "Newest failure",
  /** An older failure's name in the history; `n` is its place, newest being 1. */
  failureN: "Failure {n}",
  /** The not-found page's title. */
  notFoundTitle: "Job not found",
  /** The not-found page's description; `id` and `queue` are shown as code. */
  notFoundDescription:
    "There is no job <code>{id}</code> in queue <code>{queue}</code>. It may have finished and been cleaned up, or been removed.",
  /** The link back to the job's queue; `queue` is its name. */
  backTo: "Back to {queue}",
  /** The hidden page's title, when the caller may not read the job. */
  hiddenTitle: "Job hidden",
  /** The hidden page's description; `queue` is shown as code. */
  hiddenDescription: "You may not read the jobs of queue <code>{queue}</code>.",
});

/** The job's action buttons and their confirmations. */
export const JOB_ACTIONS_TEXT = defineMessages("jobs.jobActions", {
  /** The action buttons' group name, read by screen readers. */
  group: "Job actions",
  /** The retry button, and the retry confirmation's button. */
  retry: "Retry",
  /** The retry confirmation's button while it works. */
  retrying: "Retrying…",
  /** The retry confirmation's title. */
  retryTitle: "Retry this job?",
  /** The retry confirmation's description. */
  retryDescription: "It goes back to waiting and runs again.",
  /** The retry confirmation's checkbox. */
  resetAttempts: "Reset attempts",
  /** The reset-attempts checkbox's hint. */
  resetAttemptsHint:
    "Count attempts from zero again, so it gets its full allowance of retries.",
  /** The toast after a retry. */
  retried: "Job retried: it is waiting to run again",
  /** The promote button. */
  promote: "Promote",
  /** The promote button while it works. */
  promoting: "Promoting…",
  /** The toast after a promotion. */
  promoted: "Job promoted: it can run now",
  /** The toast's title when a promotion failed. */
  promoteFailed: "Could not promote the job",
  /** The edit button. */
  edit: "Edit",
  /** The fail button, which opens the fail dialog. */
  fail: "Fail…",
  /** The remove button, and the remove confirmation's button. */
  remove: "Remove",
  /** The remove confirmation's button while it works. */
  removing: "Removing…",
  /** The remove confirmation's title. */
  removeTitle: "Remove this job?",
  /** The remove confirmation's description; `id` is shown as code. */
  removeDescription:
    "Job <code>{id}</code> and its logs are deleted. This cannot be undone.",
  /** The toast after a removal. */
  removed: "Job removed",
});

/** The fail dialog's messages. */
export const FAIL_JOB_TEXT = defineMessages("jobs.failJob", {
  /** The dialog's title. */
  title: "Fail this job?",
  /** The dialog's description; `id` is shown as code. `failed` and `dead` are event names: keep them as they are. */
  description:
    "Job <code>{id}</code> goes to dead for good, with your reason as its failure, whatever attempts it has left. It gets the <code>failed</code> and <code>dead</code> events and a copy in its dead-letter queue.",
  /** The confirm button. */
  confirm: "Fail job",
  /** The confirm button while it works. */
  pending: "Failing…",
  /** What to type when the id is long; `count` is how many characters, `text` the characters, shown as code. */
  typeTail:
    "Type the id's last {count, plural, one {character} other {# characters}}, <code>{text}</code>, to confirm",
  /** The toast after the job was failed. */
  failed: "Job failed: it is dead, with no attempts left",
  /** The warning on a running job. */
  activeNote:
    "This job is running. Failing it does not stop its code: its worker loses the job's lock at its next heartbeat and the attempt's signal is aborted, but the processor runs until it returns, and whatever it returns or throws is discarded.",
  /** The reason field's label. */
  reason: "Reason",
  /** The reason field's hint; `max` is the most characters it takes. */
  reasonHint:
    "Recorded as the job's failure, exactly as typed. At most {max, plural, one {# character} other {# characters}}.",
  /** The reason field's error when it is too long; `max` is the most characters it takes. */
  reasonTooLong:
    "At most {max, plural, one {# character} other {# characters}}.",
  /** The reason field's error when it holds only spaces. */
  reasonBlank: "Spaces alone are not a reason: type some text.",
  /** The reason field's example. */
  reasonPlaceholder: "e.g. Cancelled by support: duplicate order",
});

/** The edit dialog's messages, and its form's checks. */
export const UPDATE_JOB_TEXT = defineMessages("jobs.updateJob", {
  /** The dialog's title. */
  title: "Edit job",
  /** The dialog's description. */
  description:
    "Change what you tick or fill in; everything else stays as it is.",
  /** The save button. */
  save: "Save",
  /** The save button while it works. */
  saving: "Saving…",
  /** The toast after a save. */
  updated: "Job updated",
  /** The checkbox that opens the data editor. */
  replaceData: "Replace the data",
  /** The priority field's label. */
  priority: "Priority",
  /** The priority field's hint; `priority` is the job's current priority. */
  priorityHint: "Lower runs first. Now {priority}; leave empty to keep it.",
  /** The run time field's label. */
  runAt: "Run at",
  /** The run time field's hint. */
  runAtHint: "Moves only a waiting or delayed job. Leave empty to keep it.",
  /** The checkbox that makes the change conditional. */
  conditional: "Only if the job is still in one of these states",
  /** The conditional checkbox's hint. */
  conditionalHint:
    "The change is skipped (and reported) if the job has moved on.",
  /** The states picker's legend. */
  onlyIn: "Only in",
  /** The form's error when nothing would change. */
  nothingChanged: "Change at least one of data, priority or run time.",
  /** The data field's error when it is empty. */
  dataMissing: "Enter the new data as JSON (null is allowed).",
  /** The states picker's error when no state is ticked. */
  noState: "Pick at least one state, or untick the condition.",
});

/** The add-job dialog's messages. */
export const ADD_JOB_TEXT = defineMessages("jobs.addJob", {
  /** The dialog's title; `queue` is shown as code. */
  title: "Add a job to <code>{queue}</code>",
  /** The submit button. */
  submit: "Add job",
  /** The toast after a job was added; `queue` is its queue. */
  added: "Job added to {queue}",
  /** The added toast's description; `id` is the job's id. */
  addedId: "Id {id}",
  /** The toast when the id was taken. */
  exists: "A job with this id already exists",
  /** The exists toast's description; `id` is the existing job's id. */
  existsDescription: "Nothing was added; {id} is the existing job.",
  /** The toasts' action, opening the job. */
  view: "View job",
  /** The empty state's title when no name may be added. */
  nothingTitle: "No job can be added here",
});

/** The fields of one job to add, shared by the add-job and add-flow dialogs, and their checks. */
export const JOB_FORM_TEXT = defineMessages("jobs.jobForm", {
  /** The cancel button of the add and edit dialogs. */
  cancel: "Cancel",
  /** The add button while it works. */
  adding: "Adding…",
  /** The empty state's description when no name may be added. `jobs.add` and `addableNames` are names in code: keep them as they are. */
  nothingDescription:
    "This API accepts no job names: adding jobs is switched off (the jobs.add action is not enabled, or the API is read-only), or no name is allowed. Ask whoever runs it to list the names in addableNames.",
  /** The name field's label. */
  name: "Name",
  /** The name select's prompt, read by screen readers. */
  chooseName: "Choose a job name",
  /** The name select's empty first option. */
  pickName: "Pick a name…",
  /** The name select's option for typing a name. */
  otherName: "Another name…",
  /** The free-text name field's label beside the select. */
  anotherName: "Another name",
  /** The name select's hint. */
  nameHintDefined: "Any name is accepted; the defined ones are listed.",
  /** The free-text name field's hint when no name is defined. */
  nameHintAny:
    "Any name is accepted. A worker must handle it for the job to run.",
  /** The name field's example. */
  namePlaceholder: "e.g. send-welcome-email",
  /** The data field's label. */
  data: "Data",
  /** The data field's hint. */
  dataHint: "JSON; null is allowed.",
  /** The data field's example: JSON, with its braces quoted. */
  dataPlaceholder: `'{' "userId": "u_123", "template": "welcome" '}'`,
  /** The options fieldset's legend. */
  options: "Options",
  /** The job id field's label. */
  jobId: "Job id",
  /** The job id field's hint; `max` is the most characters it takes. */
  jobIdHint:
    "Optional, at most {max} characters. An id that already exists returns that job instead.",
  /** The job id field's example. */
  jobIdPlaceholder: "e.g. invoice-2026-11-0042",
  /** The priority field's label. */
  priority: "Priority",
  /** The priority field's hint. */
  priorityHint: "Lower runs first.",
  /** The priority field's example. */
  priorityPlaceholder: "e.g. 10",
  /** The timing select's label. */
  run: "Run",
  /** A timing: run now. */
  timingNow: "Now",
  /** A timing: run after a delay. */
  timingDelay: "After a delay",
  /** A timing: run at a time. */
  timingRunAt: "At a time",
  /** The delay field's label. */
  delay: "Delay (ms)",
  /** The delay field's example. */
  delayPlaceholder: "e.g. 30000",
  /** The run time field's label. */
  runAt: "Run at",
  /** The attempts field's label. */
  attempts: "Attempts",
  /** The attempts field's hint. */
  attemptsHint: "Attempts allowed in total, 1 or more.",
  /** The attempts field's example. */
  attemptsPlaceholder: "e.g. 3",
  /** The backoff field's label. */
  backoff: "Backoff (ms)",
  /** The backoff field's hint. */
  backoffHint: "Fixed delay between attempts.",
  /** The backoff field's example. */
  backoffPlaceholder: "e.g. 5000",
  /** The timeout field's label. */
  timeout: "Timeout (ms)",
  /** The timeout field's hint. */
  timeoutHint: "How long one attempt may run.",
  /** The timeout field's example. */
  timeoutPlaceholder: "e.g. 60000",
  /** A number field's error when it is not whole. */
  wholeNumber: "Enter a whole number.",
  /** A number field's error when it is too small; `min` is the least it takes. */
  atLeast: "Enter {min} or more.",
  /** A number field's error when it is not a number. */
  number: "Enter a number.",
  /** The job id's error when it is too long; `max` is the most characters, `length` how many it has. */
  idTooLong: "At most {max} characters (this one has {length}).",
  /** The job id's error when it starts with a dot. */
  idDot: "An id cannot start with a dot.",
  /** The job id's error when it holds control characters. */
  idControl: "An id cannot contain control characters.",
  /** The name's error when it is empty. */
  nameMissing: "Pick or enter a job name.",
  /** The name's error when it is too long; `max` is the most characters. */
  nameTooLong: "At most {max} characters.",
  /** The data's error when it does not parse. */
  dataInvalid: "The data is not valid JSON.",
  /** The data's error when it is too large. */
  dataTooLarge: "The data is larger than the API accepts.",
  /** The data's error when it is empty. */
  dataMissing: "Enter the data as JSON (null is allowed).",
  /** The delay's error when it is empty. */
  delayMissing: "Enter the delay in milliseconds.",
  /** The run time's error when it is empty. */
  runAtMissing: "Pick when it should run.",
});

/** The job's logs card and its clear action. */
export const JOB_LOGS_TEXT = defineMessages("jobs.jobLogs", {
  /** The card's title. */
  title: "Logs",
  /** The order select's label. */
  order: "Order",
  /** An order: oldest line first. */
  orderAsc: "Oldest first",
  /** An order: newest line first. */
  orderDesc: "Newest first",
  /** Shown while the page refreshes; `seconds` is the interval, `state` the job's state as the API names it. */
  follow: "Refreshing every {seconds} s while the job is {state}.",
  /** The banner's title when the logs could not be loaded. */
  loadFailed: "Could not load the logs",
  /** The spinner while the logs load. */
  loading: "Loading the logs",
  /** The banner's title when a refresh of the logs failed. */
  refreshFailed: "Could not refresh the logs",
  /** Shown when the log is empty. */
  empty: "No log lines yet.",
  /** Shown when the page holds no lines. */
  emptyPage: "No lines on this page.",
  /** The line list's name, read by screen readers. */
  lines: "Log lines",
  /** The pager's name, read by screen readers. */
  pages: "Log pages",
  /** The line count under the list; `count` is the lines in the whole log. */
  total: "{count, plural, one {# line} other {# lines}} in all",
  /** The clear button, and the confirmation's button. */
  clear: "Clear logs…",
  /** The clear confirmation's button. */
  clearConfirm: "Clear logs",
  /** The clear confirmation's button while it works. */
  clearing: "Clearing…",
  /** The toast after a clear; `count` is the lines removed. */
  cleared: "Cleared {count, plural, one {# line} other {# lines}}",
  /** The clear confirmation's title; `count` is the lines in the log. */
  clearTitle:
    "Clear the {count, plural, one {# log line} other {# log lines}} of this job?",
  /** The clear confirmation's description; `id` is shown as code. */
  clearDescription:
    "Job <code>{id}</code>'s log is emptied, and its next line is numbered 1 again. The job itself, its state and its counters are untouched. This cannot be undone.",
  /** Why the clear button is disabled on a running job. */
  clearActive:
    "Clear logs once the job finishes — a running job is still writing to them.",
  /** Why the clear button is disabled on an empty log. */
  clearEmpty: "No lines to clear.",
});

/** The job's flow card: its parent and children. */
export const JOB_FLOW_TEXT = defineMessages("jobs.jobFlow", {
  /** The card's title. */
  title: "Flow",
  /** The parent row's label. */
  parent: "Parent",
  /** The parent row's value on the top job. */
  root: "None: this is the root",
  /** The pending row's label. */
  pending: "Pending children",
  /** Shown when the job has no children. */
  noChildren: "This job has no children.",
  /** The spinner while the children load. */
  loading: "Loading the children",
  /** The banner's title when the children could not be loaded. */
  loadFailed: "Could not load the children",
  /** The children table's name, read by screen readers. */
  children: "Children",
  /** The child column's header. */
  child: "Child",
  /** The state column's header. */
  state: "State",
  /** The outcome column's header. */
  outcome: "Outcome",
  /** The badge on a child the API cannot reach. */
  unreachable: "unreachable",
  /** The unreachable badge's hover text. */
  unreachableHint: "The child is gone, or in a queue this API cannot reach",
  /** The note when the list is cut short; `count` is how many are shown. */
  truncated:
    "Showing the first {count, plural, one {# child} other {# children}}: this job has more than the API lists at once.",
  /** A child's failure block's name; `id` is the child's id. */
  failureOf: "Failure of {id}",
  /** A child's value tree's name; `id` is the child's id. */
  valueOf: "Value of {id}",
});

/** The plain-language explanations of a failed job action. */
export const JOB_ERRORS_TEXT = defineMessages("jobs.jobErrors", {
  /** A running job's log cannot be cleared. */
  activeClearLogs:
    "It's running: a worker picked this job up and is still writing its log, so the log cannot be cleared now. Clear it once the job finishes.",
  /** A running job cannot be removed. */
  activeRemove:
    "It's running: a worker is processing this job right now, so it cannot be removed. Wait for it to finish, then try again.",
  /** A worker claimed the job while it was being failed. */
  failReclaimed:
    "A worker claimed the job again while it was being failed, so nothing changed. Refresh and try again.",
  /** The job moved to a state the action does not apply to; `state` is that state's name in lower case, `action` the action tried. */
  conflictIn:
    "{action, select, retry {The job is {state} now, so it cannot be retried. Only a completed, retrying, dead or delayed job can be retried.} promote {The job is {state} now, so it cannot be promoted. Only a delayed job can be promoted.} remove {The job is {state} now, so it cannot be removed. Refresh to see where it is now.} update {The job is {state} now, so it cannot be updated. A new run time applies only to a waiting or delayed job, and “only in” limits the change to the states you picked.} add {The job is {state} now, so it cannot be added.} fail {The job is {state} now, so it cannot be failed. Only a job that has not completed or died can be failed.} other {The job is {state} now, so it cannot be cleared of its logs. Refresh to see where it is now.}}",
  /** The job moved to another state, not named; `action` is the action tried. */
  conflictElsewhere:
    "{action, select, retry {The job is in another state now, so it cannot be retried. Only a completed, retrying, dead or delayed job can be retried.} promote {The job is in another state now, so it cannot be promoted. Only a delayed job can be promoted.} remove {The job is in another state now, so it cannot be removed. Refresh to see where it is now.} update {The job is in another state now, so it cannot be updated. A new run time applies only to a waiting or delayed job, and “only in” limits the change to the states you picked.} add {The job is in another state now, so it cannot be added.} fail {The job is in another state now, so it cannot be failed. Only a job that has not completed or died can be failed.} other {The job is in another state now, so it cannot be cleared of its logs. Refresh to see where it is now.}}",
  /** The job is gone. */
  notFound:
    "The job no longer exists: it finished and was cleaned up, or somebody removed it.",
  /** The API does not let this name be added; `name` is the job's name. */
  nameNotAddable:
    "Jobs named “{name}” may not be added over this API. Pick one of the names it allows.",
  /** The API does not let a job's name be added, and does not say which name. */
  nameNotAddableUnknown:
    "Jobs named “this” may not be added over this API. Pick one of the names it allows.",
  /** The data cannot be stored. */
  serialization:
    "The data cannot be stored: it is not serialisable for this queue's backend.",
});
