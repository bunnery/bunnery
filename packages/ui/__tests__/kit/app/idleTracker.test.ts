/**
 * The kit's idle tracker (idle-timeout plan §3, §9, PR-IT4) over a fake of
 * the server, with fake timers: what is reported and when, the popup's
 * window, zero, unlocking, sleep, another person, the tabs, and nothing
 * held while the setting is off.
 */
import type {
  IdleTracker,
  IdleTrackerOptions,
} from "../../../app/kit/idle/tracker";
import type { FakeIdleSetting } from "./idleServer";
import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import {
  createIdleTracker,
  IDLE_OFF_RECHECK_MS,
  IDLE_SEND_EVERY_MS,
} from "../../../app/kit/idle/tracker";
import { expectAbsent } from "../../harness/assert";
import { HandleLedger, nativeSleep } from "../../harness/handleLedger";
import { setupDom } from "./dom";
import { FakeIdleServer, settle } from "./idleServer";

setupDom();

const MINUTE = 60_000;

/** Undoes what a test set up. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

/** A started tracker over a fake server with `setting`. */
function track(
  setting: Partial<FakeIdleSetting> | null = {},
  options: IdleTrackerOptions = {},
): { server: FakeIdleServer; tracker: IdleTracker } {
  const server = new FakeIdleServer(setting);
  const tracker = createIdleTracker(server.calls4(), options);
  tracker.start();
  undo.push(() => tracker.stop());
  return { server, tracker };
}

/**
 * Moves the fake clock by `ms`, one timer at a time, letting answers settle
 * after each, so an answer is applied at the time its call was made, as it
 * would be with a fast server. One `advanceTimersByTime` over several timers
 * runs no promise reactions between them (Bun's fake timers, like Jest's), so
 * an answer would be applied only at the end of the step, late by up to the
 * step. A timer at the target marks the end; one due at the target itself
 * runs too, as `advanceTimersByTime` would run it.
 */
async function advance(ms: number): Promise<void> {
  const target = Date.now() + ms;
  const end = setTimeout(() => {}, ms);
  for (let steps = 0; Date.now() < target; steps++) {
    if (steps > 100_000) {
      clearTimeout(end);
      throw new Error(`advance(${ms}): more than 100000 timers, a loop?`);
    }
    jest.advanceTimersToNextTimer();
    await settle();
  }
  jest.advanceTimersByTime(0);
  await settle();
}

/** The phase `tracker` is in now, then every one it passes through, in order, without repeats. */
function phases(tracker: IdleTracker): string[] {
  const seen: string[] = [tracker.getSnapshot().phase];
  tracker.subscribe(() => {
    const { phase } = tracker.getSnapshot();
    if (seen.at(-1) !== phase) seen.push(phase);
  });
  return seen;
}

/** A person's event on the page. */
function person(type: string): void {
  document.dispatchEvent(new Event(type, { bubbles: true }));
}

describe("the idle tracker, fake timers", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  // Before the harness's own afterEach, which waits on real timers.
  afterEach(() => {
    for (const step of undo.splice(0).reverse()) step();
    jest.useRealTimers();
  });

  it("asks once, then follows the server's count", async () => {
    const { server, tracker } = track();
    expect(tracker.getSnapshot().phase).toBe("checking");
    await settle();
    expect(server.named("state")).toHaveLength(1);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("active");
    expect(snapshot.operatorId).toBe("op-ada");
    expect(snapshot.deadline).toBe(server.endsAt);
  });

  it("background time never extends the session: nothing is reported without a person", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(13 * MINUTE + 50_000);
    expect(server.named("activity")).toEqual([]);
    // Only the first question so far: no polling of its own either.
    expect(server.named("state")).toHaveLength(1);
    expect(tracker.getSnapshot().phase).toBe("active");
  });

  it("reports a person's activity at once, then at most every 20 s, and only the kinds the setting counts", async () => {
    const { server } = track();
    await settle();
    person("pointermove");
    await settle();
    expect(server.named("activity").map((call) => call.kinds)).toEqual([
      ["pointer"],
    ]);
    await advance(5_000);
    person("keydown");
    person("pointerdown");
    person("wheel"); // scrolling is not counted by default
    await advance(5_000);
    expect(server.named("activity")).toHaveLength(1);
    await advance(IDLE_SEND_EVERY_MS - 10_000);
    const calls = server.named("activity");
    expect(calls).toHaveLength(2);
    expect([...calls[1]!.kinds!].sort()).toEqual(["keyboard", "pointer"]);
    expect(calls[1]!.at - calls[0]!.at).toBe(IDLE_SEND_EVERY_MS);
  });

  it("a host's report counts navigation and reads; a change is the server's to see", async () => {
    const { server, tracker } = track({
      activity: ["navigation", "read", "write"],
    });
    await settle();
    tracker.report("write");
    person("pointermove");
    await settle();
    expect(server.named("activity")).toEqual([]);
    tracker.report("navigation");
    await settle();
    expect(server.named("activity").map((call) => call.kinds)).toEqual([
      ["navigation"],
    ]);
  });

  it("a host's report of a kind the setting does not count is dropped", async () => {
    const { server, tracker } = track({ activity: ["navigation", "write"] });
    await settle();
    tracker.report("read");
    await advance(IDLE_SEND_EVERY_MS);
    expect(server.named("activity")).toEqual([]);
  });

  it("sends unsent activity just before the warning window opens, and the popup stays shut", async () => {
    const { server, tracker } = track({
      timeoutMs: 30_000,
      warnBeforeMs: 15_000,
    });
    await settle();
    person("pointermove"); // sent at once: ends at 30 s
    await settle();
    await advance(5_000);
    person("keydown"); // due at 20 s, but the window opens at 15 s
    await advance(8_000);
    const calls = server.named("activity");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.kinds).toEqual(["keyboard"]);
    expect(calls[1]!.at - calls[0]!.at).toBe(13_000);
    expect(tracker.getSnapshot().phase).toBe("active");
  });

  it("asks before showing the popup, then counts down by the second", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(14 * MINUTE - 2_000);
    expect(server.named("state")).toHaveLength(2);
    expect(tracker.getSnapshot().phase).toBe("active");
    await advance(2_000);
    expect(tracker.getSnapshot().phase).toBe("warning");
    expect(tracker.getSnapshot().secondsLeft).toBe(60);
    await advance(1_000);
    expect(tracker.getSnapshot().secondsLeft).toBe(59);
    await advance(29_000);
    expect(tracker.getSnapshot().secondsLeft).toBe(30);
  });

  it("does not open the popup when the server says another tab kept the session going", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(10 * MINUTE);
    server.endsAt = Date.now() + 15 * MINUTE; // activity elsewhere
    await advance(4 * MINUTE);
    expect(tracker.getSnapshot().phase).toBe("active");
    expect(tracker.getSnapshot().deadline).toBe(server.endsAt);
  });

  it("in the window, moving the mouse does nothing; Stay signed in confirms", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(14 * MINUTE + 5_000);
    expect(tracker.getSnapshot().phase).toBe("warning");
    person("pointermove");
    person("keydown");
    tracker.report("navigation");
    await advance(1_000);
    expect(server.named("activity")).toEqual([]);
    tracker.confirm();
    expect(tracker.getSnapshot().pending).toBe("confirm");
    await settle();
    expect(server.named("activity").map((call) => call.kinds)).toEqual([
      ["confirm"],
    ]);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("active");
    expectAbsent(snapshot.pending, "the pending action");
    expect(snapshot.deadline).toBe(Date.now() + 15 * MINUTE);
  });

  it("the clock helper applies each answer when its call was made: the deadline stays the server's", async () => {
    const { server, tracker } = track();
    await settle();
    // Across the question before the window: answered at once, so the
    // deadline is the server's to the millisecond, not the end of a step.
    await advance(14 * MINUTE + 5_000);
    expect(server.named("state").length).toBeGreaterThan(1);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("warning");
    expect(snapshot.deadline).toBe(server.endsAt);
    expect(snapshot.secondsLeft).toBe(55);
  });

  it("at zero covers the page first, then the server decides: signed out, the host's cookies cleared", async () => {
    let signedOut = 0;
    const { server, tracker } = track({}, { onSignedOut: () => signedOut++ });
    await settle();
    await advance(15 * MINUTE - 250);
    expect(tracker.getSnapshot().phase).toBe("warning");
    const seen = phases(tracker);
    await advance(250);
    expect(seen).toEqual(["warning", "covered", "signedOut"]);
    expect(server.named("end")).toHaveLength(1);
    expect(tracker.getSnapshot().signedOutDone).toBe(true);
    expect(signedOut).toBe(1);
  });

  it("at zero with lock: locked, then a wrong try says the tries left and the right one reopens", async () => {
    const { server, tracker } = track({ onExpire: "lock" });
    await settle();
    await advance(15 * MINUTE);
    let snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("locked");
    expect(snapshot.unlockWith).toBe("password");
    // Locked, a person's activity is not reported.
    person("pointermove");
    await settle();
    expect(server.named("activity")).toEqual([]);

    const wrong = tracker.unlock({ password: "nope" });
    expect(tracker.getSnapshot().pending).toBe("unlock");
    await wrong;
    snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("locked");
    expect(snapshot.attemptsLeft).toBe(4);
    expectAbsent(snapshot.pending, "the pending action");

    await tracker.unlock({ password: "correct horse" });
    snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("active");
    expectAbsent(snapshot.attemptsLeft, "the tries left");
    expect(snapshot.deadline).toBe(Date.now() + 15 * MINUTE);
  });

  it("the fifth wrong try signs out", async () => {
    const { server, tracker } = track({ onExpire: "lock" });
    await settle();
    await advance(15 * MINUTE);
    for (let i = 0; i < 5; i++) await tracker.unlock({ password: "nope" });
    await settle();
    expect(tracker.getSnapshot().phase).toBe("signedOut");
    expect(server.named("end")).toHaveLength(1);
  });

  it("cannot reach the server: the popup opens at the local warning point, the page is covered at zero, and it keeps asking", async () => {
    const { server, tracker } = track();
    await settle();
    server.unreachable = true;
    await advance(14 * MINUTE);
    let snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("warning");
    expect(snapshot.unreachable).toBe(true);
    await advance(MINUTE);
    expect(tracker.getSnapshot().phase).toBe("covered");
    const asked = server.named("state").length;
    await advance(30_000);
    expect(server.named("state").length).toBeGreaterThan(asked);
    expect(tracker.getSnapshot().phase).toBe("covered");
    server.unreachable = false;
    await advance(15_000);
    snapshot = tracker.getSnapshot();
    expect(snapshot.phase).toBe("signedOut");
    expect(snapshot.unreachable).toBe(false);
  });

  it("Stay signed in that cannot reach the server is retried while the popup shows", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(14 * MINUTE + 5_000);
    server.unreachable = true;
    tracker.confirm();
    await settle();
    expect(tracker.getSnapshot().unreachable).toBe(true);
    expect(tracker.getSnapshot().phase).toBe("warning");
    server.unreachable = false;
    await advance(2_000);
    expect(server.named("activity")).toHaveLength(2);
    expect(tracker.getSnapshot().phase).toBe("active");
  });

  it("after the computer slept past the end, covers the page at once, then asks", async () => {
    const { server, tracker } = track({ onExpire: "lock" });
    await settle();
    await advance(MINUTE);
    // Asleep: the clock jumps 20 minutes, the timer fires late.
    const seen = phases(tracker);
    jest.setSystemTime(Date.now() + 20 * MINUTE);
    jest.advanceTimersByTime(13 * MINUTE);
    await settle();
    // Covered before the server was asked, never the popup in between.
    expect(seen).toEqual(["active", "covered", "locked"]);
    expect(server.named("state")).toHaveLength(2);
  });

  it("when the tab comes back, re-syncs with the server", async () => {
    const { server, tracker } = track();
    await settle();
    server.endsAt = Date.now() + 30_000; // the server's count moved
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(server.named("state")).toHaveLength(2);
    expect(tracker.getSnapshot().phase).toBe("warning");
  });

  it("another person signed in meanwhile: a new generation, and the host is told", async () => {
    let changed = 0;
    const { server, tracker } = track(
      { onExpire: "lock" },
      { onIdentityChange: () => changed++ },
    );
    await settle();
    await advance(15 * MINUTE);
    expect(tracker.getSnapshot().phase).toBe("locked");
    server.operatorId = "op-bob";
    await tracker.unlock({ password: "correct horse" });
    const snapshot = tracker.getSnapshot();
    expect(snapshot.operatorId).toBe("op-bob");
    expect(snapshot.generation).toBe(1);
    expect(changed).toBe(1);
  });

  it("the host's client saw the session refused: expired signs out, locked asks and locks", async () => {
    const one = track({ onExpire: "lock" });
    await settle();
    one.server.state = "locked";
    one.tracker.refused("locked");
    expect(one.tracker.getSnapshot().phase).toBe("covered");
    await settle();
    expect(one.tracker.getSnapshot().phase).toBe("locked");

    const two = track();
    await settle();
    two.tracker.refused("expired");
    await settle();
    expect(two.tracker.getSnapshot().phase).toBe("signedOut");
    expect(two.server.named("end")).toHaveLength(1);
  });

  it("Sign out now ends the session, and a late answer never brings the page back", async () => {
    const { server, tracker } = track();
    await settle();
    await advance(14 * MINUTE + 5_000);
    server.hold = (call) => call.name === "state";
    document.dispatchEvent(new Event("visibilitychange")); // a check in flight
    tracker.signOut();
    await settle();
    expect(tracker.getSnapshot().phase).toBe("signedOut");
    server.state = "active";
    server.release();
    await settle();
    expect(tracker.getSnapshot().phase).toBe("signedOut");
    expect(server.named("end")).toHaveLength(1);
  });

  it("signing out that cannot reach the server is retried until it can", async () => {
    let signedOut = 0;
    const { server, tracker } = track({}, { onSignedOut: () => signedOut++ });
    await settle();
    server.unreachable = true;
    tracker.signOut();
    await settle();
    expect(tracker.getSnapshot().phase).toBe("signedOut");
    expect(tracker.getSnapshot().unreachable).toBe(true);
    expect(signedOut).toBe(0);
    server.unreachable = false;
    await advance(2_000);
    expect(tracker.getSnapshot().signedOutDone).toBe(true);
    expect(signedOut).toBe(1);
  });

  it("off: a navigation re-asks at most once a minute, to notice the setting turned on", async () => {
    const { server, tracker } = track(null);
    await settle();
    expect(tracker.getSnapshot().phase).toBe("off");
    tracker.report("navigation");
    await settle();
    expect(server.named("state")).toHaveLength(1); // asked a moment ago
    await advance(IDLE_OFF_RECHECK_MS);
    server.setting = {
      timeoutMs: 15 * MINUTE,
      warnBeforeMs: MINUTE,
      activity: ["pointer"],
      onExpire: "logout",
      unlockWith: "password",
    };
    server.endsAt = Date.now() + 15 * MINUTE;
    tracker.report("navigation");
    tracker.report("navigation");
    await settle();
    expect(server.named("state")).toHaveLength(2);
    expect(tracker.getSnapshot().phase).toBe("active");
  });
});

describe("the idle tracker, real timers", () => {
  it("off: no listener, no timer, nothing left open", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    const { tracker } = track(null, { channel: "idle-off" });
    await settle();
    expect(tracker.getSnapshot().phase).toBe("off");
    expect(ledger.opened("listener")).toEqual([]);
    expect(ledger.opened("timeout")).toEqual([]);
    expect(ledger.opened("interval")).toEqual([]);
  });

  it("negative control: tracking, it holds listeners and a timer until stopped", async () => {
    const ledger = new HandleLedger();
    ledger.install();
    undo.push(() => {
      ledger.disposeAll();
      ledger.uninstall();
    });
    const { tracker } = track();
    await settle();
    expect(ledger.outstanding().length).toBeGreaterThan(0);
    expect(() => ledger.assertNoneOpen()).toThrow(/outlived the unmount/);
    tracker.stop();
    ledger.assertNoneOpen();
  });

  it("the tabs tell each other: a lock in one locks the other, and an unlock opens both", async () => {
    const server = new FakeIdleServer({ onExpire: "lock" });
    const a = createIdleTracker(server.calls4(), { channel: "idle-tabs" });
    const b = createIdleTracker(server.calls4(), { channel: "idle-tabs" });
    a.start();
    b.start();
    undo.push(() => {
      a.stop();
      b.stop();
    });
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 100 && !check(); i++) await nativeSleep(5);
      expect(check()).toBe(true);
    };
    await until(
      () =>
        a.getSnapshot().phase === "active" &&
        b.getSnapshot().phase === "active",
    );
    server.state = "locked";
    a.refused("locked");
    await until(() => a.getSnapshot().phase === "locked");
    await until(() => b.getSnapshot().phase === "locked");
    await a.unlock({ password: "correct horse" });
    expect(a.getSnapshot().phase).toBe("active");
    await until(() => b.getSnapshot().phase === "active");
  });
});
