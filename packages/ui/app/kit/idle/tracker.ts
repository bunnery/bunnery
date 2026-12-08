/**
 * The idle tracker (idle-timeout plan §3, §9): what the browser knows about
 * the person's session, kept outside React so its timers are testable with
 * fake ones, and read by the guard through `useSyncExternalStore`.
 *
 * The server decides; the tracker only follows. It keeps a local deadline
 * from the server's `remainingMs` (so a wrong clock on the computer does not
 * matter), reports the activity kinds the setting counts at most every
 * {@link IDLE_SEND_EVERY_MS}, sends any unsent activity just before the
 * warning window opens, asks the server before showing the popup, and covers
 * the page at zero whatever the server says. Background refreshes are never
 * reported: only what a person did.
 *
 * With no idle timeout (`idle: null`) it holds no listener and no timer.
 */
import type {
  IdleActivityKind,
  IdleAnswer,
  IdleCallOptions,
  IdleReportKind,
  IdleSessionCalls,
  IdleUnlockInput,
  IdleUnlockWith,
} from "./types";

/** Activity is reported at most this often, ms (plan §3). */
export const IDLE_SEND_EVERY_MS = 20_000;

/** Unsent activity is sent this long before the warning window opens, ms. */
export const IDLE_FLUSH_LEAD_MS = 2_000;

/** A timer that fires this much later than asked means the computer slept or the clock moved, ms. */
export const IDLE_GAP_MS = 2_000;

/** While the setting is off, a navigation re-asks the server at most this often, ms, to notice it turned on. */
export const IDLE_OFF_RECHECK_MS = 60_000;

/** How long to wait before each retry of a call the server did not answer, ms; the last repeats. */
export const IDLE_RETRY_MS: readonly number[] = [2_000, 4_000, 8_000, 15_000];

/** The DOM events behind each activity kind the browser sees itself. */
const DOM_EVENTS: Readonly<
  Partial<Record<IdleActivityKind, readonly string[]>>
> = {
  pointer: ["pointerdown", "pointermove"],
  keyboard: ["keydown"],
  scroll: ["wheel", "scroll"],
};

/** Where the tracker is. */
export type IdlePhase =
  /** Asking the server for the first time. */
  | "checking"
  /** No idle timeout applies: nothing is tracked. */
  | "off"
  /** Tracking; the popup is not showing. */
  | "active"
  /** The popup counts down. */
  | "warning"
  /** Time is up (or the server refused the session) and the page is covered while the server is asked. */
  | "covered"
  /** The session is locked: the page is out of the document until it is unlocked. */
  | "locked"
  /** The session ended: the person is signed out. */
  | "signedOut";

/** What the tracker knows, as the guard renders it. */
export interface IdleSnapshot {
  /** Where it is. */
  readonly phase: IdlePhase;
  /** When the session ends without activity, by this computer's clock (ms since the epoch), or `null`. */
  readonly deadline: number | null;
  /** Whole seconds left while the popup shows; `null` otherwise. */
  readonly secondsLeft: number | null;
  /** How long before the end the popup shows, ms. */
  readonly warnBeforeMs: number;
  /** What happens at the end. */
  readonly onExpire: "logout" | "lock";
  /** What unlocks a locked session. */
  readonly unlockWith: IdleUnlockWith;
  /** Who is signed in, once known. */
  readonly operatorId: string | null;
  /** Bumped when a different person signed in: the kept page is thrown away and the UI starts afresh. */
  readonly generation: number;
  /** Whether the last call failed to reach the server (it is being retried). */
  readonly unreachable: boolean;
  /** The tries left after a wrong unlock; `null` before one. */
  readonly attemptsLeft: number | null;
  /** The person's action in flight, for the buttons' busy state. */
  readonly pending: "confirm" | "unlock" | "end" | null;
  /** Whether signing out finished (the host's cookies are cleared). */
  readonly signedOutDone: boolean;
}

/** Options of {@link createIdleTracker}. */
export interface IdleTrackerOptions {
  /** Where to listen for pointer, keyboard and scroll activity. Defaults to `document`, so activity anywhere on an embedding host's page counts. */
  target?: EventTarget;
  /** The `BroadcastChannel` the tabs of one UI tell each other on, or none when omitted (plan §9.5). */
  channel?: string;
  /** Called once signing out finished; the host sends the person to its sign-in. */
  onSignedOut?: () => void;
  /** Called when a different person signed in meanwhile; the host drops its cached data. */
  onIdentityChange?: () => void;
}

/** The tracker. */
export interface IdleTracker {
  /** Calls `listener` on every change; returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** What it knows now. A new object after each change. */
  getSnapshot: () => IdleSnapshot;
  /** Asks the server and starts tracking. Safe to call again after {@link stop}. */
  start: () => void;
  /** Removes every listener and timer and aborts every request. */
  stop: () => void;
  /** The host reports an activity the page cannot see itself: `navigation` (another screen), `read` (data loaded by hand) or `write` (a change, which the server counts itself). */
  report: (kind: IdleActivityKind) => void;
  /** The host's API client saw the server refuse the session (`401 session_expired` or `session_locked`). */
  refused: (reason: "expired" | "locked") => void;
  /** "Stay signed in". */
  confirm: () => void;
  /** "Sign out now", or "Sign out instead" on the lock screen. */
  signOut: () => void;
  /** Unlocks with what the person typed; resolves once the server answered. */
  unlock: (input: IdleUnlockInput) => Promise<void>;
}

/** A message between tabs. */
interface TabMessage {
  /** What happened in the tab that sent it. */
  type: "activity" | "locked" | "unlocked" | "signedOut";
}

/** The snapshot before the first answer. */
const INITIAL: IdleSnapshot = {
  phase: "checking",
  deadline: null,
  secondsLeft: null,
  warnBeforeMs: 0,
  onExpire: "logout",
  unlockWith: "password",
  operatorId: null,
  generation: 0,
  unreachable: false,
  attemptsLeft: null,
  pending: null,
  signedOutDone: false,
};

/** Whole seconds from `now` to `deadline`, never below 0. */
function secondsUntil(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1_000));
}

/** Creates a tracker over `calls`. Nothing runs until {@link IdleTracker.start}. */
export function createIdleTracker(
  calls: IdleSessionCalls,
  options: IdleTrackerOptions = {},
): IdleTracker {
  const listeners = new Set<() => void>();
  let snapshot: IdleSnapshot = INITIAL;
  /** The activity kinds the setting counts. */
  let counted: readonly IdleActivityKind[] = [];
  /** Activity seen since the last report. */
  const unsent = new Set<IdleReportKind>();
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let sending = false;
  let lastAskedAt = Number.NEGATIVE_INFINITY;
  let lastOffCheckAt = Number.NEGATIVE_INFINITY;
  let retries = 0;
  /** Answers are applied in the order they were asked: a late one never overwrites a newer one. */
  let asked = 0;
  let applied = 0;
  let running = false;
  let controller = new AbortController();
  let channel: BroadcastChannel | null = null;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const domListeners: [string, EventListener][] = [];
  let watchingVisibility = false;

  function set(patch: Partial<IdleSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }

  // ── Timers ──────────────────────────────────────────────────────────────
  function clear(name: string) {
    const handle = timers.get(name);
    if (handle !== undefined) {
      clearTimeout(handle);
      timers.delete(name);
    }
  }
  function clearAll() {
    for (const name of [...timers.keys()]) clear(name);
  }
  /** Runs `fn` in `ms`; a timer that fires much later (sleep, a clock change) re-syncs instead. */
  function later(name: string, ms: number, fn: () => void) {
    clear(name);
    const wait = Math.max(0, ms);
    const due = Date.now() + wait;
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name);
        if (!running) return;
        if (Date.now() - due > IDLE_GAP_MS) resync();
        else fn();
      }, wait),
    );
  }
  function retryLater(name: string, fn: () => void) {
    const wait = IDLE_RETRY_MS[Math.min(retries, IDLE_RETRY_MS.length - 1)];
    retries += 1;
    later(name, wait, fn);
  }

  // ── Listeners ───────────────────────────────────────────────────────────
  const onDomActivity =
    (kind: IdleActivityKind): EventListener =>
    () =>
      noteActivity(kind);
  function detach() {
    const target = options.target ?? document;
    for (const [type, listener] of domListeners.splice(0))
      target.removeEventListener(type, listener, { capture: true });
  }
  function attach() {
    detach();
    const target = options.target ?? document;
    for (const kind of counted) {
      for (const type of DOM_EVENTS[kind] ?? []) {
        const listener = onDomActivity(kind);
        target.addEventListener(type, listener, {
          capture: true,
          passive: true,
        });
        domListeners.push([type, listener]);
      }
    }
  }
  function onVisibility() {
    if (document.visibilityState === "visible") resync();
  }
  function watchVisibility(on: boolean) {
    if (on === watchingVisibility) return;
    watchingVisibility = on;
    if (on) document.addEventListener("visibilitychange", onVisibility);
    else document.removeEventListener("visibilitychange", onVisibility);
  }
  /** The tabs' channel is open only while there is a session to track. */
  function openChannel() {
    if (
      channel !== null ||
      options.channel === undefined ||
      typeof BroadcastChannel !== "function"
    )
      return;
    channel = new BroadcastChannel(options.channel);
    channel.addEventListener("message", onMessage as EventListener);
  }
  function closeChannel() {
    if (channel === null) return;
    channel.removeEventListener("message", onMessage as EventListener);
    channel.close();
    channel = null;
  }
  function post(type: TabMessage["type"]) {
    channel?.postMessage({ type } satisfies TabMessage);
  }
  function onMessage(event: MessageEvent<TabMessage>) {
    const { phase } = snapshot;
    switch (event.data?.type) {
      case "activity":
        if (phase === "warning" || phase === "covered") check();
        break;
      case "locked":
        if (phase === "active" || phase === "warning") cover();
        break;
      case "unlocked":
        if (phase === "locked" || phase === "covered") check();
        break;
      case "signedOut":
        if (phase !== "signedOut" && phase !== "off") check();
        break;
      default:
        break;
    }
  }

  // ── Answers ─────────────────────────────────────────────────────────────
  /** Sends a call and applies its answer in order; `onError` handles a failure to reach the server. */
  function ask(
    send: (options: IdleCallOptions) => Promise<IdleAnswer>,
    onError: () => void,
  ): Promise<void> {
    const seq = ++asked;
    const { signal } = controller;
    lastAskedAt = Date.now();
    return send({ signal }).then(
      (answer) => {
        if (signal.aborted || seq < applied) return;
        applied = seq;
        retries = 0;
        apply(answer);
      },
      () => {
        if (signal.aborted) return;
        onError();
      },
    );
  }

  function apply(answer: IdleAnswer) {
    // Signing out is final: a late answer never brings the page back.
    if (snapshot.phase === "signedOut") return;
    if (answer.kind === "refused") {
      if (answer.reason === "expired") signedOut();
      else if (snapshot.phase !== "locked") {
        // The refusal carries no setting: ask what unlocks it. `GET /session`
        // answers a locked session, so this cannot loop.
        cover();
      }
      return;
    }
    if (answer.kind === "failed") {
      set({
        attemptsLeft: answer.attemptsLeft,
        pending: null,
        unreachable: false,
      });
      return;
    }
    const changed =
      snapshot.operatorId !== null && snapshot.operatorId !== answer.operatorId;
    const identity: Partial<IdleSnapshot> = changed
      ? { operatorId: answer.operatorId, generation: snapshot.generation + 1 }
      : { operatorId: answer.operatorId };
    if (changed) options.onIdentityChange?.();
    const { idle } = answer;
    if (idle === null) {
      lastOffCheckAt = Date.now();
      counted = [];
      unsent.clear();
      detach();
      watchVisibility(false);
      closeChannel();
      clearAll();
      set({
        ...identity,
        phase: "off",
        deadline: null,
        secondsLeft: null,
        unreachable: false,
        pending: null,
        attemptsLeft: null,
      });
      return;
    }
    openChannel();
    const common: Partial<IdleSnapshot> = {
      ...identity,
      warnBeforeMs: idle.warnBeforeMs,
      onExpire: idle.onExpire,
      unlockWith: idle.unlockWith,
      unreachable: false,
    };
    if (idle.state === "locked") {
      const was = snapshot.phase;
      counted = [];
      unsent.clear();
      detach();
      clearAll();
      watchVisibility(false);
      set({
        ...common,
        phase: "locked",
        deadline: null,
        secondsLeft: null,
        pending: snapshot.pending === "unlock" ? "unlock" : null,
      });
      if (was !== "locked") post("locked");
      return;
    }
    const now = Date.now();
    const deadline = now + idle.remainingMs;
    const warning = idle.remainingMs <= idle.warnBeforeMs;
    const wasLocked = snapshot.phase === "locked";
    counted = idle.activity;
    if (warning) {
      unsent.clear();
      detach();
    } else {
      attach();
    }
    watchVisibility(true);
    set({
      ...common,
      phase: warning ? "warning" : "active",
      deadline,
      secondsLeft: warning ? secondsUntil(deadline, now) : null,
      pending: null,
      attemptsLeft: null,
      signedOutDone: false,
    });
    if (wasLocked) post("unlocked");
    schedule();
  }

  // ── The clock ───────────────────────────────────────────────────────────
  function schedule() {
    clear("main");
    const { phase, deadline, warnBeforeMs } = snapshot;
    if (deadline === null) return;
    const now = Date.now();
    if (phase === "active") {
      const warnAt = deadline - warnBeforeMs;
      const askAt = warnAt - IDLE_FLUSH_LEAD_MS;
      if (now < askAt) later("main", askAt - now, atWarnPoint);
      else later("main", warnAt - now, startWarning);
      return;
    }
    if (phase === "warning") {
      const left = deadline - now;
      if (left <= 0) {
        expire();
        return;
      }
      // Tick on the deadline's second boundaries, so the display turns over on time.
      later("main", left % 1_000 || 1_000, tick);
    }
  }

  /** Just before the window opens: send what is unsent, or ask; the answer decides. */
  function atWarnPoint() {
    if (unsent.size > 0) send(true);
    else check();
  }

  /** Opens the popup without asking again (the server was asked moments ago). */
  function startWarning() {
    if (snapshot.phase !== "active" || snapshot.deadline === null) return;
    if (Date.now() - lastAskedAt > IDLE_FLUSH_LEAD_MS + 1_000) {
      check();
      return;
    }
    unsent.clear();
    detach();
    set({
      phase: "warning",
      secondsLeft: secondsUntil(snapshot.deadline, Date.now()),
    });
    schedule();
  }

  function tick() {
    if (snapshot.phase !== "warning" || snapshot.deadline === null) return;
    const left = secondsUntil(snapshot.deadline, Date.now());
    if (left !== snapshot.secondsLeft) set({ secondsLeft: left });
    schedule();
  }

  /** Zero: cover the page first, then ask the server what became of the session. */
  function expire() {
    cover();
  }

  /** Covers the page and asks; retried until the server answers. */
  function cover() {
    if (snapshot.phase === "signedOut") return;
    clearAll();
    detach();
    unsent.clear();
    set({ phase: "covered", secondsLeft: null, pending: null });
    check();
  }

  /** After sleep, a clock change or the tab coming back: cover if time seems up, then ask. */
  function resync() {
    const { phase, deadline } = snapshot;
    if (phase === "off" || phase === "signedOut" || phase === "locked") return;
    if (
      (phase === "active" || phase === "warning") &&
      deadline !== null &&
      Date.now() >= deadline
    ) {
      cover();
      return;
    }
    check();
  }

  /** Asks the server (`state`). On failure: covered stays covered, and the popup opens at the local warning point anyway. */
  function check() {
    void ask(
      (o) => calls.state(o),
      () => {
        // The first answer never came: show the page (the server still
        // refuses whatever it must), and keep asking.
        set(
          snapshot.phase === "checking"
            ? { unreachable: true, phase: "off" }
            : { unreachable: true },
        );
        const { phase, deadline, warnBeforeMs } = snapshot;
        if (
          phase === "active" &&
          deadline !== null &&
          Date.now() >= deadline - warnBeforeMs
        ) {
          detach();
          set({
            phase: "warning",
            secondsLeft: secondsUntil(deadline, Date.now()),
          });
          schedule();
        }
        retryLater("retry", check);
      },
    );
  }

  // ── Activity ────────────────────────────────────────────────────────────
  function noteActivity(kind: IdleActivityKind) {
    if (snapshot.phase === "off") {
      if (
        running &&
        kind === "navigation" &&
        Date.now() - lastOffCheckAt >= IDLE_OFF_RECHECK_MS
      ) {
        lastOffCheckAt = Date.now();
        check();
      }
      return;
    }
    // In the warning window only "Stay signed in" and a change count.
    if (snapshot.phase !== "active" || kind === "write") return;
    if (!counted.includes(kind)) return;
    unsent.add(kind);
    if (sending || timers.has("send")) return;
    const wait = lastSentAt + IDLE_SEND_EVERY_MS - Date.now();
    if (wait <= 0) send(false);
    else later("send", wait, () => send(false));
  }

  /** Reports the unsent activity; `beforeWindow` also when none is due, as the window opens. */
  function send(beforeWindow: boolean) {
    clear("send");
    if (unsent.size === 0) {
      if (beforeWindow) check();
      return;
    }
    const kinds = [...unsent];
    unsent.clear();
    sending = true;
    lastSentAt = Date.now();
    void ask(
      (o) => calls.activity(kinds, o),
      () => {
        for (const kind of kinds) unsent.add(kind);
        if (beforeWindow) check();
      },
    ).finally(() => {
      sending = false;
    });
  }

  // ── Signing out ─────────────────────────────────────────────────────────
  function runEnd() {
    set({ pending: "end" });
    const { signal } = controller;
    calls.end({ signal }).then(
      () => {
        if (signal.aborted) return;
        retries = 0;
        set({ pending: null, signedOutDone: true, unreachable: false });
        options.onSignedOut?.();
      },
      () => {
        if (signal.aborted) return;
        set({ unreachable: true });
        retryLater("retry", runEnd);
      },
    );
  }
  function signedOut() {
    if (snapshot.phase === "signedOut") return;
    clearAll();
    detach();
    watchVisibility(false);
    unsent.clear();
    set({
      phase: "signedOut",
      deadline: null,
      secondsLeft: null,
      attemptsLeft: null,
      unreachable: false,
    });
    post("signedOut");
    closeChannel();
    runEnd();
  }

  function confirmOnce() {
    set({ pending: "confirm" });
    void ask(
      (o) => calls.activity(["confirm"], o),
      () => {
        set({ unreachable: true });
        if (snapshot.phase === "warning") retryLater("retry", confirmOnce);
      },
    ).then(() => {
      if (snapshot.phase === "active") post("activity");
    });
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    start: () => {
      if (running) return;
      running = true;
      controller = new AbortController();
      const { phase } = snapshot;
      if (phase === "signedOut") {
        if (!snapshot.signedOutDone) runEnd();
        return;
      }
      check();
    },
    stop: () => {
      if (!running) return;
      running = false;
      controller.abort();
      clearAll();
      detach();
      watchVisibility(false);
      sending = false;
      closeChannel();
      if (snapshot.pending !== null) set({ pending: null });
    },
    report: (kind) => noteActivity(kind),
    refused: (reason) => {
      if (!running) return;
      if (reason === "expired") signedOut();
      else if (snapshot.phase !== "locked" && snapshot.phase !== "signedOut")
        cover();
    },
    confirm: () => {
      if (snapshot.phase !== "warning" || snapshot.pending !== null) return;
      clear("retry");
      confirmOnce();
    },
    signOut: () => {
      if (!running) return;
      signedOut();
    },
    unlock: async (input) => {
      if (snapshot.phase !== "locked" || snapshot.pending !== null) return;
      set({ pending: "unlock" });
      await ask(
        (o) => calls.unlock(input, o),
        () => set({ unreachable: true, pending: null }),
      );
      if (snapshot.pending === "unlock") set({ pending: null });
    },
  };
}
