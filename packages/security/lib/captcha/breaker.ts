/**
 * One CAPTCHA provider's breaker: after `failures` unavailable answers in a
 * row, each within `window` of the last, the provider is down for
 * `cooldown`; the rules' `onUnavailable` then answers at once, with no call.
 * Once the cooldown ends, one trial call is let through: an answer closes
 * the breaker, another failure opens it again. In memory, per process.
 *
 * It also remembers the provider's last unavailable answer, which decides
 * whether a rule's fallback provider is accepted, breaker or not.
 */
import type { CaptchaBreaker } from "./providers";

/** The cooldown that decides a fallback's acceptance when the breaker is off. */
const DEFAULT_COOLDOWN_MS = 30_000;

/** A provider's breaker state, as `security.status().captcha` reports it. */
export interface CaptchaProviderStatus {
  /** The provider's name in `captchaProviders()`. */
  readonly provider: string;
  /** `up`: called as usual; `down`: not called until `downUntil`; `trial`: one call is deciding. */
  readonly state: "up" | "down" | "trial";
  /** Unavailable answers in a row so far. */
  readonly failures: number;
  /** When a down provider is tried again, epoch ms; `undefined` when it is up. */
  readonly downUntil: number | undefined;
  /** When it last could not answer, epoch ms; `undefined` when it never failed. */
  readonly lastUnavailableAt: number | undefined;
}

/** A provider's breaker. */
export class ProviderBreaker {
  /** Unavailable answers in a row. */
  #failures = 0;
  /** When the last of them came. */
  #lastFailureAt: number | undefined;
  /** Until when it is open; `undefined` when closed. */
  #openUntil: number | undefined;
  /** Whether a trial call is in flight. */
  #trial = false;
  /** When it last could not answer. */
  #lastUnavailableAt: number | undefined;

  constructor(
    /** The provider's name. */
    readonly name: string,
    /** The settings; `undefined` when the breaker is off (it then only remembers the last failure). */
    readonly settings: CaptchaBreaker | undefined,
  ) {}

  /** Whether a call may be made now; at the cooldown's end, the first caller makes the trial call. */
  allow(now: number): boolean {
    if (this.#openUntil === undefined) return true;
    if (now < this.#openUntil || this.#trial) return false;
    this.#trial = true;
    return true;
  }

  /** Whether it is open (down, or deciding on a trial). */
  down(now: number): boolean {
    return (
      this.#openUntil !== undefined && (now < this.#openUntil || this.#trial)
    );
  }

  /** Whether it is down, or could not answer within its cooldown: a fallback is accepted then. */
  troubled(now: number): boolean {
    if (this.down(now)) return true;
    const cooldown = this.settings?.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    return (
      this.#lastUnavailableAt !== undefined &&
      now - this.#lastUnavailableAt < cooldown
    );
  }

  /** Records an answer (a verdict on the token, either way). */
  answered(): void {
    this.#failures = 0;
    this.#lastFailureAt = undefined;
    this.#openUntil = undefined;
    this.#trial = false;
  }

  /** Records an unavailable answer; `true` when it opened the breaker. */
  failed(now: number): boolean {
    this.#lastUnavailableAt = now;
    const settings = this.settings;
    if (settings === undefined) return false;
    if (this.#trial) {
      this.#trial = false;
      this.#failures += 1;
      this.#lastFailureAt = now;
      this.#openUntil = now + settings.cooldownMs;
      return false;
    }
    if (
      this.#lastFailureAt !== undefined &&
      now - this.#lastFailureAt > settings.windowMs
    ) {
      this.#failures = 0;
    }
    this.#failures += 1;
    this.#lastFailureAt = now;
    if (this.#openUntil === undefined && this.#failures >= settings.failures) {
      this.#openUntil = now + settings.cooldownMs;
      return true;
    }
    return false;
  }

  /** Its state. */
  status(now: number): CaptchaProviderStatus {
    const open = this.#openUntil !== undefined;
    return {
      provider: this.name,
      state: !open
        ? "up"
        : this.#trial || now >= (this.#openUntil ?? 0)
          ? "trial"
          : "down",
      failures: this.#failures,
      downUntil: this.#openUntil,
      lastUnavailableAt: this.#lastUnavailableAt,
    };
  }
}
