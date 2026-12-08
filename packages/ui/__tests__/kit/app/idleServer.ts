/**
 * A fake of the idle timeout's server side (@bunnery/security's `/session`
 * routes, plan §3 and §6), as the kit's four calls: it keeps the session's
 * end by `Date.now()` (so fake timers move it), counts the activity it is
 * told about as the server does (in the warning window only `confirm`),
 * locks or ends a session whose time is up, and allows five unlock tries.
 * Every call is logged; `unreachable` makes every call fail.
 */
import type {
  IdleActivityKind,
  IdleAnswer,
  IdleReportKind,
  IdleSessionCalls,
  IdleUnlockInput,
  IdleUnlockWith,
} from "../../../app/kit/idle/types";

/** The fake's setting. */
export interface FakeIdleSetting {
  /** The timeout, ms. Default 15 minutes. */
  timeoutMs: number;
  /** The warning, ms. Default a minute. */
  warnBeforeMs: number;
  /** What counts. Default pointer, keyboard, navigation and write. */
  activity: IdleActivityKind[];
  /** What happens at the end. Default `logout`. */
  onExpire: "logout" | "lock";
  /** What unlocks. Default `password`. */
  unlockWith: IdleUnlockWith;
}

/** One call the fake answered. */
export interface FakeIdleCall {
  /** Which call. */
  name: "state" | "activity" | "unlock" | "end";
  /** `activity`'s kinds. */
  kinds?: readonly IdleReportKind[];
  /** `unlock`'s input. */
  input?: IdleUnlockInput;
  /** When, by `Date.now()`. */
  at: number;
}

/** The fake server. */
export class FakeIdleServer {
  /** The setting; `null` is "no idle timeout". */
  setting: FakeIdleSetting | null;
  /** Who is signed in. */
  operatorId = "op-ada";
  /** The session's state. */
  state: "active" | "locked" | "ended" = "active";
  /** When the session ends without activity, by `Date.now()`. */
  endsAt: number;
  /** Wrong unlock tries so far. */
  wrongTries = 0;
  /** The password and code that unlock. */
  secrets = { password: "correct horse", code: "123456" };
  /** Every call fails while set (the server cannot be reached). */
  unreachable = false;
  /** Calls whose answer is held back until {@link release}. */
  hold: ((call: FakeIdleCall) => boolean) | null = null;
  /** Every call, in order. */
  readonly calls: FakeIdleCall[] = [];
  /** Held calls' resolvers. */
  readonly #held: (() => void)[] = [];

  constructor(setting: Partial<FakeIdleSetting> | null = {}) {
    this.setting =
      setting === null
        ? null
        : {
            timeoutMs: 15 * 60_000,
            warnBeforeMs: 60_000,
            activity: ["pointer", "keyboard", "navigation", "write"],
            onExpire: "logout",
            unlockWith: "password",
            ...setting,
          };
    this.endsAt = Date.now() + (this.setting?.timeoutMs ?? 0);
  }

  /** Answers every held call. */
  release(): void {
    for (const resolve of this.#held.splice(0)) resolve();
  }

  /** The calls named `name`. */
  named(name: FakeIdleCall["name"]): FakeIdleCall[] {
    return this.calls.filter((call) => call.name === name);
  }

  /** Expires the session if its time is up, as the server's check does. */
  #check(): void {
    if (this.setting === null || this.state !== "active") return;
    if (Date.now() >= this.endsAt)
      this.state = this.setting.onExpire === "lock" ? "locked" : "ended";
  }

  /** The answer for the session now. */
  #answer(): IdleAnswer {
    this.#check();
    if (this.setting === null)
      return { kind: "session", operatorId: this.operatorId, idle: null };
    if (this.state === "ended") return { kind: "refused", reason: "expired" };
    return {
      kind: "session",
      operatorId: this.operatorId,
      idle: {
        state: this.state,
        remainingMs:
          this.state === "locked" ? 0 : Math.max(0, this.endsAt - Date.now()),
        warnBeforeMs: this.setting.warnBeforeMs,
        activity: this.setting.activity,
        onExpire: this.setting.onExpire,
        unlockWith: this.setting.unlockWith,
      },
    };
  }

  /** Logs `call`, waits while it is held, fails while unreachable, then answers. */
  async #serve<T>(call: Omit<FakeIdleCall, "at">, answer: () => T): Promise<T> {
    const logged = { ...call, at: Date.now() };
    this.calls.push(logged);
    if (this.hold?.(logged))
      await new Promise<void>((resolve) => this.#held.push(resolve));
    if (this.unreachable) throw new TypeError("Failed to fetch");
    return answer();
  }

  /** The four calls over this fake. */
  calls4(): IdleSessionCalls {
    return {
      state: () => this.#serve({ name: "state" }, () => this.#answer()),
      activity: (kinds) =>
        this.#serve({ name: "activity", kinds }, () => {
          this.#check();
          if (this.state === "locked")
            return { kind: "refused", reason: "locked" } as const;
          if (this.state === "active" && this.setting !== null) {
            const inWindow =
              this.endsAt - Date.now() <= this.setting.warnBeforeMs;
            if (!inWindow || kinds.includes("confirm"))
              this.endsAt = Date.now() + this.setting.timeoutMs;
          }
          return this.#answer();
        }),
      unlock: (input) =>
        this.#serve({ name: "unlock", input }, (): IdleAnswer => {
          this.#check();
          if (this.state === "ended")
            return { kind: "refused", reason: "expired" };
          if (this.state !== "locked" || this.setting === null)
            return this.#answer();
          const asks = this.setting.unlockWith;
          const ok =
            (asks === "totp" || input.password === this.secrets.password) &&
            (asks === "password" || input.code === this.secrets.code);
          if (!ok) {
            this.wrongTries += 1;
            if (this.wrongTries >= 5) {
              this.state = "ended";
              return { kind: "refused", reason: "expired" };
            }
            return { kind: "failed", attemptsLeft: 5 - this.wrongTries };
          }
          this.wrongTries = 0;
          this.state = "active";
          this.endsAt = Date.now() + this.setting.timeoutMs;
          return this.#answer();
        }),
      end: () =>
        this.#serve({ name: "end" }, () => {
          this.state = "ended";
        }),
    };
  }
}

/** Lets every queued promise settle (the fake's answers, the tracker's handling). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
