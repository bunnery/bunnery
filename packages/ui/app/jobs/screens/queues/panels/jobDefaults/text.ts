/**
 * The job-defaults panel's text, its Settings… editor's and its Apply to
 * pending jobs… dialog's: the sentences they share are said once, so the
 * panel, the editor and the apply dialog cannot disagree.
 */
import { defineMessages } from "../../../../../kit/i18n";

/** The Job defaults panel's and its Settings… editor's messages. */
export const JOB_DEFAULTS_TEXT = defineMessages("jobs.jobDefaults", {
  /** What the "code" values are (`codeSource` `"api"`), on the panel and in the editor. */
  codeSourceHint:
    "“Code” is what this API's own service is configured with. A producer in another service may be configured differently; a stored value replaces them all alike.",
  /** Beside Reset: what a reset cannot undo. */
  resetCannotRestore:
    "Resetting changes jobs added from now on. It cannot restore jobs already rewritten by Apply to pending jobs: they keep the values written to them.",
  /** The Attempts option's label. */
  attemptsLabel: "Attempts",
  /** The Attempts option's explanation. */
  attemptsHint:
    "How many times a job runs before it is dead, the first run included.",
  /** The Backoff option's label. */
  backoffLabel: "Backoff",
  /** The Backoff option's explanation. */
  backoffHint: "How long a failed job waits before its next attempt.",
  /** The Timeout option's label. */
  timeoutLabel: "Timeout (ms)",
  /** The Timeout option's explanation. */
  timeoutHint:
    "How long one attempt may run before it fails; 0 means no timeout.",
  /** The Priority option's label. */
  priorityLabel: "Priority",
  /** The Priority option's explanation. */
  priorityHint: "Lower runs first.",
  /** The completed jobs' retention option's label. */
  removeOnCompleteLabel: "Completed jobs",
  /** The completed jobs' retention option's explanation. */
  removeOnCompleteHint: "How long a completed job is kept.",
  /** The dead jobs' retention option's label. */
  removeOnFailLabel: "Dead jobs",
  /** The dead jobs' retention option's explanation. */
  removeOnFailHint: "How long a job that ran out of attempts is kept.",
  /** The log lines option's label. */
  keepLogsLabel: "Log lines kept",
  /** The log lines option's explanation. */
  keepLogsHint: "The newest log lines each job keeps.",
  /** The stack traces option's label. */
  keepStacktracesLabel: "Stack traces kept",
  /** The stack traces option's explanation. */
  keepStacktracesHint: "The failure stack traces each job keeps.",
  /** A missing value; `what` names the field (`delay`, `longestDelay`, `count`, `age`, or any other for a plain value). */
  enterValue:
    "Enter {what, select, delay {a delay} longestDelay {the longest delay} count {the count} age {the age} other {a value}}.",
  /** A value out of bounds; `what` as in the missing value, `min` and `max` the bounds. */
  wholeNumber:
    "{what, select, delay {A delay} longestDelay {The longest delay} count {The count} age {The age} other {A value}} must be a whole number from {min, number} to {max, number}.",
  /** A longest delay below the delay. */
  longestBelowDelay: "The longest delay must be at least the delay.",
  /** A jitter out of bounds; `min` and `max` are the bounds. */
  jitterRange: "Jitter must be from {min} to {max}.",
  /** A retention limit with neither a count nor an age. */
  countOrAge: "Enter a count, an age, or both.",
  /** A retention of `true`. */
  removedAtOnce: "removed at once",
  /** A retention of `false`. */
  keptForever: "kept forever",
  /** A retention of a bare count. */
  newestKept: "the newest {count, number} kept",
  /** A retention of a count only. */
  keptCount: "kept: the newest {count, number}",
  /** A retention of an age only; `ttl` is a duration ("1d"). */
  keptAge: "kept: for {ttl}",
  /** A retention of a count and an age; `ttl` is a duration ("1d"). */
  keptCountAndAge: "kept: the newest {count, number}, for {ttl}",
  /** A value of none: no backoff, no timeout. */
  none: "none",
  /** A fixed backoff of a bare number; `delay` is a duration. */
  backoffFixed: "fixed, {delay}",
  /** A backoff's strategy and delay; `type` is the strategy's name (`fixed`, `exponential`), `delay` a duration. */
  backoffTyped: "{type}, {delay}",
  /** A backoff's longest delay; `max` is a duration. */
  backoffAtMost: "at most {max}",
  /** A backoff with jitter. */
  backoffJitter: "jitter",
  /** A backoff's jitter as a percentage. */
  backoffJitterPercent: "{percent}% jitter",
  /** Log lines kept: every one. */
  everyLine: "every line",
  /** The banner's title when the defaults fail to load. */
  loadFailed: "Could not load the job defaults",
  /** The spinner's label while the defaults load. */
  loading: "Loading the job defaults",
  /** The panel's introduction; `<code>` marks code, `time` is how long a change takes to reach producers. */
  intro:
    "What a job added to this queue gets for an option its <code>add()</code> does not pass. A stored override beats the code’s defaults and <code>define()</code> defaults; only an option passed explicitly on <code>add()</code> wins. A change reaches producers within about {time}.",
  /** The table's accessible name. */
  tableLabel: "Job defaults",
  /** The Option column's header. */
  optionHeader: "Option",
  /** The effective value column's header. */
  getsHeader: "A job gets",
  /** The code value column's header. */
  codeHeader: "Code",
  /** The override column's header. */
  overrideHeader: "Override",
  /** The badge of an overridden option. */
  overridden: "Overridden",
  /** An option that is not overridden. */
  codeValue: "code value",
  /** When the defaults last changed; `<relative>` shows how long ago. */
  lastChanged: "Last changed <relative></relative>.",
  /** The pending jobs' subheading. */
  pendingHeading: "Pending jobs",
  /** The pending jobs' total. */
  total: "Total",
  /** The note under the pending counts. */
  pendingNote:
    "Pending jobs keep the values they were added with: saving changes only jobs added afterwards. Applying the defaults to them is a separate action.",
  /** The button opening the editor. */
  settings: "Settings…",
  /** The button opening the apply dialog; `count` is the jobs pending. */
  applyTo:
    "Apply to {count, plural, one {# pending job} other {# pending jobs}}…",
  /** Why there is no apply button: nothing is overridden. */
  nothingOverridden:
    "Nothing is overridden, so there is nothing to apply to pending jobs.",
  /** Why there is no apply button: no job is pending. */
  noPending:
    "No jobs are pending in the states the defaults can be applied to.",
  /** What saving or resetting says; `time` is how long a change takes to reach producers. */
  propagation: "Producers pick this up within about {time}.",
  /** The toast after saving; `queue` is its name, `propagation` the sentence above. */
  saved: "Saved the job defaults of {queue}. {propagation}",
  /** The toast after resetting; `queue` is its name, `propagation` the sentence above. */
  resetDone:
    "Reset the job defaults of {queue} to the code values. {propagation}",
  /** The editor's title; `queue` is its name. */
  dialogTitle: "Job defaults of {queue}",
  /** The editor's description; `<code>` marks code, `queue` is its name. */
  dialogDescription:
    "What a job added to <code>{queue}</code> gets for an option its <code>add()</code> does not pass. A stored value here beats the code’s defaults, <code>define()</code> defaults included; only an option passed explicitly on <code>add()</code> wins. Saving changes jobs added from now on; jobs already waiting keep their values unless you apply the defaults to them.",
  /** The editor's cancel button. */
  cancel: "Cancel",
  /** The save button while saving. */
  saving: "Saving…",
  /** The save button. */
  save: "Save defaults",
  /** The note when the defaults changed since the editor opened. */
  conflict:
    "The job defaults changed since you opened them — someone else saved or reset them. Nothing was saved. Re-read them, then make your change again.",
  /** The re-read button while re-reading. */
  rereading: "Re-reading…",
  /** The re-read button. */
  reread: "Re-read the defaults",
  /** The banner's title when saving fails. */
  saveFailed: "Could not save the job defaults",
  /** An option's values: what a job gets `now`, and the `code` value. */
  nowAndCode: "Now: {now} · Code: {code}",
  /** An option set back to the code's value once saved; `code` is that value. */
  usesCode: "Will use the code value ({code}) once saved.",
  /** The button undoing "use code value". */
  keepStored: "Keep the stored value",
  /** The button setting an option back to the code's value. */
  useCode: "Use code value",
  /** The reset button while resetting. */
  resetting: "Resetting…",
  /** The reset button. */
  resetToCode: "Reset to code values",
  /** A number option's hint: its explanation `hint`, then its bounds. */
  numberHint: "{hint} {min}–{max}.",
  /** A number option's example. */
  numberPlaceholder: "e.g. 3",
  /** The backoff strategy's label. */
  backoffStrategy: "Backoff strategy",
  /** The backoff strategy's hint. */
  backoffStrategyHint:
    "Fixed waits the delay every time; exponential doubles it after each attempt. Other strategies can be set only in code.",
  /** The backoff delay's label. */
  backoffDelay: "Backoff delay (ms)",
  /** A field's bounds. */
  range: "{min}–{max}.",
  /** The backoff delay's example. */
  backoffDelayPlaceholder: "e.g. 5000",
  /** The backoff's longest delay's label. */
  backoffMax: "Backoff longest delay (ms)",
  /** The backoff's longest delay's hint; `max` is its bound. */
  backoffMaxHint:
    "Optional, at least the delay; empty means uncapped. Up to {max}.",
  /** The backoff's longest delay's example. */
  backoffMaxPlaceholder: "e.g. 600000",
  /** The backoff jitter's label. */
  backoffJitterLabel: "Backoff jitter",
  /** The backoff jitter's hint; `min` and `max` are its bounds. */
  backoffJitterHint: "Optional fraction of each delay randomised, {min}–{max}.",
  /** The backoff jitter's example. */
  backoffJitterPlaceholder: "e.g. 0.2",
  /** The retention option: keep forever. */
  retentionKeep: "Keep forever",
  /** The retention option: keep a count and/or an age. */
  retentionLimit: "Keep the newest, or for a while",
  /** The retention option: remove at once. */
  retentionRemove: "Remove at once",
  /** A retention's hint when removing at once; `hint` is the option's explanation. */
  removeHint:
    "{hint} Removing at once discards every result (or failure) as the job settles.",
  /** A retention's count label; `label` is the option's. */
  mostKept: "{label}: most kept",
  /** A retention count's hint; `min` and `max` are its bounds. */
  mostKeptHint: "Optional, {min}–{max}.",
  /** A retention count's example. */
  mostKeptPlaceholder: "e.g. 1000",
  /** A retention's age label; `label` is the option's. */
  keptFor: "{label}: kept for (ms)",
  /** A retention age's hint; `max` is its bound. */
  keptForHint: "Optional, up to {max} (a year).",
  /** A retention age's example. */
  keptForPlaceholder: "e.g. 86400000",
});

/** The Apply to pending jobs… dialog's messages. */
export const APPLY_DEFAULTS_TEXT = defineMessages("jobs.applyDefaults", {
  /** Whether the apply action is reversible: the dialog's description. */
  irreversible:
    "This rewrites the jobs in place and cannot be undone: their previous values are not kept, so a later reset does not restore them.",
  /** What including jobs added before the explicit record means, under its checkbox. */
  includeUnmarkedHint:
    "Jobs added before this version of @bunnery/jobs did not record which options their add() passed explicitly. Left unticked, they are skipped and counted. Ticked, every option of theirs is treated as a default, so a value their add() did pass may be replaced.",
  /** What lowering `attempts` does to a job that has used them up. */
  exhaustedWarning:
    "Attempts is being lowered. A job that has already made at least the new number of attempts is not dropped: it gets ONE final attempt, and dies if that fails.",
  /** The apply button; `count` is the jobs pending in the chosen states. */
  apply: "Apply to {count, plural, one {# pending job} other {# pending jobs}}",
  /** The dialog's title; `queue` is its name. */
  title: "Apply the job defaults of {queue} to pending jobs?",
  /** The cancel button. */
  cancel: "Cancel",
  /** The preview button after a preview. */
  previewAgain: "Preview again",
  /** The preview button. */
  preview: "Preview (dry run)",
  /** The cancel button once pressed, while the batch in flight ends. */
  stopping: "Stopping after this batch…",
  /** The button resuming a stopped or failed walk. */
  resume: "Continue from where it stopped",
  /** The close button. */
  close: "Close",
  /** What the walk writes; `<code>` marks code. */
  writes:
    "Writes, into each pending job whose own <code>add()</code> did not pass it:",
  /** The written values' list's accessible name. */
  valuesWritten: "Values written",
  /** One written value: the option's `label` and its `value`. */
  valueWritten: "{label}: {value}",
  /** Nothing to apply. */
  nothingOverridden: "Nothing is overridden, so there is nothing to apply.",
  /** The states' legend. */
  states: "States",
  /** A state's checkbox: the `state`'s name and the jobs pending in it. */
  state: "{state} ({count, number})",
  /** No state ticked. */
  tickOne: "Tick at least one state.",
  /** The checkbox including jobs added before the explicit record. */
  includeUnmarked: "Include jobs added before this version",
  /** The upper bound note; `count` is the jobs pending in the chosen states. */
  upperBound:
    "{count, plural, one {# pending job} other {# pending jobs}} is an upper bound: jobs that passed these options explicitly, or were added before this version, are counted in it and left alone. Run a preview for the exact figure. Active, completed and dead jobs are never touched.",
  /** The note when priority is overridden. */
  priorityNote:
    "Changing priority re-sorts the backlog: until the walk ends, some jobs are re-sorted and others not yet.",
  /** After the exhausted warning: how many such jobs the preview found. */
  previewFound:
    "The preview found {count, plural, one {# such job} other {# such jobs}}.",
  /** The preview section's accessible name. */
  previewLabel: "Preview",
  /** The preview section's heading. */
  previewHeading: "Preview: nothing was written",
  /**
   * The walk's progress: `dryRun` is `yes` for a preview, then the jobs
   * `examined` of about `upperBound`, `rewritten` so far, in `batches`.
   */
  progress:
    "{dryRun, select, yes {Previewing} other {Applying}}… examined {examined, number} of about {upperBound, number}; {dryRun, select, yes {would rewrite} other {rewritten}} {rewritten, number} so far ({batches, plural, one {# batch} other {# batches}}).",
  /** The progress bar's accessible name. */
  jobsExamined: "Jobs examined",
  /**
   * The note when the defaults changed mid-walk: `dryRun` is `yes` for a
   * preview; with `showRewritten` `yes`, the jobs `rewritten` already.
   */
  conflict:
    "The job defaults changed since you confirmed them — someone saved or reset them. Nothing more was {dryRun, select, yes {previewed} other {applied}}.{showRewritten, select, yes { {rewritten, plural, one {# job} other {# jobs}} had already been rewritten with the values you confirmed.} other {}} Re-read them, check them, and apply again.",
  /** The re-read button while re-reading. */
  rereading: "Re-reading…",
  /** The re-read button. */
  reread: "Re-read the defaults",
  /** A walk that ended; `dryRun` is `yes` for a preview. */
  done: "{dryRun, select, yes {Previewed} other {Applied}} to every pending job in the chosen states.",
  /** A walk cancelled after `batches`. */
  cancelled:
    "Stopped after {batches, plural, one {# batch} other {# batches}}. The jobs not reached yet keep their values; apply again to continue.",
  /** The banner's title of a walk a failed batch stopped after `batches`. */
  failed:
    "Stopped: a batch failed after {batches, plural, one {# batch} other {# batches}}",
  /** The count of jobs examined. */
  examined: "Examined",
  /** The count of jobs a preview would rewrite. */
  wouldRewrite: "Would be rewritten",
  /** The count of jobs rewritten. */
  rewritten: "Rewritten",
  /** The count of jobs unchanged. */
  unchanged: "Unchanged",
  /** The count of jobs skipped because their add() passed the values. */
  skippedExplicit: "Skipped as explicit",
  /** What that count means. */
  skippedExplicitHint: "their own add() passed every value that would change",
  /** The count of jobs skipped because they were added before the explicit record. */
  skippedUnmarked: "Skipped, added before this version",
  /** The count of jobs that moved. */
  moved: "Moved",
  /** What that count means. */
  movedHint: "left the chosen states before their write; at least this many",
  /** The count of exhausted jobs. */
  exhausted: "Exhausted",
  /** What that count means. */
  exhaustedHint:
    "part of rewritten: already at the new attempts, so one final attempt each",
  /** The warning about exhausted jobs: `count` of them; `dryRun` is `yes` for a preview. */
  exhaustedResult:
    "{count, plural, one {# job} other {# jobs}} {dryRun, select, yes {would get} other {got}} one final attempt: each has already made at least the new number of attempts, and dies if that attempt fails.",
  /** A walk that would never end: the API answered the cursor it was sent. */
  loopStuck:
    "The API answered the same cursor it was sent, so the walk would never end.",
});
