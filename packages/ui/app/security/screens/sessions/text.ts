/** The Sessions screen's messages (`/sessions`), and its form's checks and choices. */
import { defineMessages } from "../../../kit/i18n/define";

/** The Sessions screen's messages. */
export const SESSIONS_TEXT = defineMessages("security.sessions", {
  /** The page's title. */
  title: "Sessions",
  /** The page's description. */
  description: "Sign out people who leave the security admin unattended.",
  /** The error's title when the setting cannot be read. */
  readError: "The session setting could not be read",
  /** The skeleton's name while the setting loads. */
  loading: "Loading the session setting",
  /** The toast once the setting is saved. */
  saved: "Session setting saved",
  /** The note when the host gave the security API no `sessions` hook; the code tags hold option and function names. */
  noHook:
    "This server cannot sign anyone out yet, so the setting is read-only. Its host has to give the security API a <code>sessions</code> option: an <code>end</code> hook that ends a session, and <code>factors</code> and <code>verify</code> to lock the screen instead. On @bunnery/auth, <code>authSessions(auth)</code> gives all of them.",
  /** The note when the save waits for a second operator under two-person approvals. */
  approval:
    "A longer or shorter timeout changes everyone's protection, so this change waits for a second operator.",
  /** That note's link to the approval. */
  seeApproval: "See the approval",
  /** The alert when someone else saved since the setting was read. */
  conflict:
    "Someone changed the session setting since you opened it, so your changes were not saved. Reload to see theirs, then make yours again.",
  /** The button reading the setting again after a conflict. */
  reload: "Reload",
  /** The banner's title when the save failed. */
  saveError: "The session setting was not saved",
  /** The card's title. */
  card: "Idle timeout",
  /** The checkbox turning the timeout on. */
  enabled: "Sign out or lock after inactivity",
  /** Its hint when the server sets no ceiling. */
  enabledHint:
    "Turn it on once every instance of the control plane runs this version: an older one does not enforce it.",
  /** Its hint when the server sets a ceiling; `ceiling` is the longest timeout it allows, as written in its configuration (`30m`). */
  enabledCeiling: "This server keeps it on, at {ceiling} or less.",
  /** The timeout field's label. */
  after: "After",
  /** The timeout field's hint when the server sets no ceiling. */
  afterHint: "From 1m to 24h, such as 15m or 1h 30m.",
  /** The timeout field's hint when the server sets a ceiling; `ceiling` is the longest timeout it allows, as written in its configuration. */
  afterCeiling: "This server allows at most {ceiling}.",
  /** The timeout field's example, in the duration format the field takes. */
  afterPlaceholder: "15m",
  /** The warning field's label. */
  warn: "Warn this long before",
  /** The warning field's hint. */
  warnHint: "From 10s to half the timeout, such as 60s.",
  /** The warning field's example, in the duration format the field takes. */
  warnPlaceholder: "60s",
  /** The legend of the kinds of activity. */
  activity: "What counts as activity",
  /** The hint under that legend. */
  activityHint:
    "Screens that refresh themselves never count, so a forgotten tab does not keep anyone signed in.",
  /** The legend of what happens at the end. */
  onExpire: "When the time is up",
  /** The choice of signing out at the end. */
  logout: "Sign out",
  /** Its hint. */
  logoutHint: "Ends their sign-in on every page of the app that shares it.",
  /** The choice of locking the screen at the end. */
  lock: "Lock the screen",
  /** Its hint. */
  lockHint:
    "Hides the security admin until they confirm who they are. Unsaved changes are kept.",
  /** The label of the choice of what unlocks a locked session. */
  unlockWith: "Unlock with",
  /** Its hint. */
  unlockHint:
    "People without it (a social sign-in, say) are signed out instead.",
  /** The action bar's state when the form differs from the stored setting. */
  changed: "Unsaved changes.",
  /** The action bar's state when it does not. */
  unchanged: "No changes.",
  /** The sentence after that state. */
  stepUp: "Saving asks you to confirm it is you.",
  /** The button putting the stored setting back in the form. */
  discard: "Discard changes",
  /** The save button while it saves. */
  saving: "Saving…",
  /** The save button. */
  save: "Save changes",
});

/** The Sessions form's choices and the problems its checks find. */
export const SESSION_FORM_TEXT = defineMessages("security.sessionForm", {
  /** The activity of moving a mouse or touching the screen. */
  pointer: "Mouse or touch",
  /** Its hint. */
  pointerHint: "Moving the pointer, clicking, tapping.",
  /** The activity of using the keyboard. */
  keyboard: "Keyboard",
  /** Its hint. */
  keyboardHint: "Pressing any key.",
  /** The activity of scrolling. */
  scroll: "Scrolling",
  /** Its hint. */
  scrollHint: "Scrolling a page or a list.",
  /** The activity of going to another screen. */
  navigation: "Opening a screen",
  /** Its hint. */
  navigationHint: "Going to another screen.",
  /** The activity of loading data. */
  read: "Loading data",
  /** Its hint. */
  readHint: "A search, a filter, the next page.",
  /** The activity of saving a change. */
  write: "Making a change",
  /** Its hint. */
  writeHint: "Anything saved, sent or deleted.",
  /** Unlocking with the password. */
  unlockPassword: "Password",
  /** Unlocking with an authenticator app's code. */
  unlockTotp: "Authenticator code",
  /** Unlocking with both. */
  unlockBoth: "Password and authenticator code",
  /** Unlocking with the authenticator code, or the password for someone who has none set up. */
  unlockEither: "Authenticator code, or password without one",
  /** A duration field left empty; `example` is a duration as the field takes it (`15m`). */
  durationMissing: "Enter a duration, such as {example}.",
  /** A duration too short or too long to be one; `min` and `max` are the lengths allowed, `example` a duration as the field takes it. */
  durationLength: "Write it in {min} to {max} characters, such as {example}.",
  /** A duration that does not read as one; `example` is a duration as the field takes it. */
  durationFormat:
    "Write a number with its unit, such as {example} or 1h 30m (s, m, h).",
  /** The timeout turned off on a server that requires one; `max` is the longest timeout it allows, as written in its configuration. */
  required:
    "This server requires a timeout of at most {max}: it cannot be turned off.",
  /** A timeout out of the API's range. */
  timeoutRange: "Choose from 1 minute to 24 hours.",
  /** A timeout over the server's ceiling; `max` is that ceiling, as written in its configuration. */
  timeoutCeiling: "This server allows at most {max}.",
  /** A warning shorter than the API allows. */
  warnShort: "Warn at least 10 seconds before.",
  /** A warning longer than half the timeout; `duration` is half the timeout, in words. */
  warnLong: "Warn at most half the timeout before: {duration}.",
  /** No kind of activity chosen. */
  activityMissing: "Choose at least one kind of activity.",
});
