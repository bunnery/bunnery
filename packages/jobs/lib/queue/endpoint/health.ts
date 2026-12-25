/**
 * A remote endpoint's health: the evidence the worker gathers (canaries,
 * readiness answers, the platform's own probe, round trips) and the one
 * state it adds up to, as the Workers page shows it. Internal.
 *
 * The state, in order of what wins:
 *
 * - `unhealthy` (`breaker-open`): no work is sent.
 * - `degraded`: working with a caveat. The last canary failed
 *   (`canary-failed`), the executor says it is not ready (`no-capacity`),
 *   the canary took more than half its timeout (`canary-slow`), the path
 *   buffers streams (`buffering`), the executor has no canary
 *   (`not-functionally-probed`), or the transport cannot report during an
 *   attempt (`no-in-attempt-reporting`).
 * - `unknown`: nothing proved yet.
 * - `healthy`: a canary passed, and nothing above applies.
 */

import type { RemoteCapacity } from "../../remote/types";

/** One of the four states. */
export type EndpointHealthState =
  "healthy" | "degraded" | "unhealthy" | "unknown";

/** Why the state is not `healthy`. */
export type EndpointHealthReason =
  | "buffering"
  | "no-in-attempt-reporting"
  | "canary-failed"
  | "canary-slow"
  | "no-capacity"
  | "breaker-open"
  | "not-functionally-probed";

/** The last canary, as the record shows it. */
export interface CanaryReport {
  /** When it ended, epoch ms. */
  at: number;
  /** Whether it passed. */
  ok: boolean;
  /** How long it took, in ms. */
  latencyMs: number;
  /** Why it failed, secret-free. */
  detail?: string;
}

/** The platform's own probe, as the record shows it. */
export interface PlatformReport {
  /** Whether the platform reports itself up. */
  ok: boolean;
  /** What it said. */
  detail?: string;
  /** How long the probe took, in ms. */
  latencyMs?: number;
  /** When it ran, epoch ms. */
  at: number;
}

/** What the record's `remote.health` carries. */
export interface EndpointHealthInfo {
  /** The state. */
  state: EndpointHealthState;
  /** Why, when not `healthy`. */
  reason?: EndpointHealthReason;
  /** The last round trip, in ms, when one was measured. */
  rttMs?: number;
  /** The capacity the executor last reported. */
  capacity?: { inFlight: number; max: number; accepting: boolean };
  /** The last canary. */
  canary?: CanaryReport;
  /** The platform's own probe, when `probePlatform` is on. */
  platform?: PlatformReport;
}

/** What the state is computed from, besides the evidence held here. */
export interface HealthInputs {
  /** Whether the breaker is open. */
  breakerOpen: boolean;
  /** Whether a handshake has been verified. */
  handshaken: boolean;
  /** Whether the executor runs the canary and the target lets it. */
  canary: boolean;
  /** Whether the path was found to buffer streams. */
  buffered: boolean;
  /** Whether the executor can say anything while an attempt runs (a stream, or `status`). */
  reports: boolean;
}

/** The evidence, and the state it adds up to. */
export class EndpointHealth {
  /** The last canary. */
  canary: CanaryReport | undefined;
  /** The platform's last probe. */
  platform: PlatformReport | undefined;
  /** The capacity last reported. */
  capacity: RemoteCapacity | undefined;
  /** The last round trip, in ms. */
  rttMs: number | undefined;
  /** Why the executor says it is not ready, while it does; `undefined` when ready. */
  notReady: string | undefined;
  /** Whether a readiness answer has come at all. */
  answered = false;
  /** Periodic canaries failed in a row. */
  canaryFailures = 0;
  /** The canary's timeout, for the slow threshold. */
  readonly #canaryTimeoutMs: number;

  constructor(
    /** The canary's timeout, in ms: one slower than half of it is `canary-slow`. */
    canaryTimeoutMs: number,
  ) {
    this.#canaryTimeoutMs = canaryTimeoutMs;
  }

  /** The state and its reason. */
  state(inputs: HealthInputs): {
    /** The state. */
    state: EndpointHealthState;
    /** Why, when not healthy. */
    reason?: EndpointHealthReason;
  } {
    if (inputs.breakerOpen) {
      return { state: "unhealthy", reason: "breaker-open" };
    }
    if (!inputs.handshaken) {
      return { state: "unknown" };
    }
    if (this.canary?.ok === false) {
      return { state: "degraded", reason: "canary-failed" };
    }
    if (this.notReady !== undefined) {
      return { state: "degraded", reason: "no-capacity" };
    }
    if (inputs.canary && this.canary === undefined) {
      return { state: "unknown" };
    }
    if (!inputs.canary && !this.answered) {
      return { state: "unknown" };
    }
    if (
      this.canary !== undefined &&
      this.canary.latencyMs > this.#canaryTimeoutMs / 2
    ) {
      return { state: "degraded", reason: "canary-slow" };
    }
    if (inputs.buffered) {
      return { state: "degraded", reason: "buffering" };
    }
    if (!inputs.canary) {
      return { state: "degraded", reason: "not-functionally-probed" };
    }
    if (!inputs.reports) {
      return { state: "degraded", reason: "no-in-attempt-reporting" };
    }
    return { state: "healthy" };
  }

  /** The record's `remote.health`. */
  info(inputs: HealthInputs): EndpointHealthInfo {
    const { state, reason } = this.state(inputs);
    return {
      state,
      ...(reason === undefined ? {} : { reason }),
      ...(this.rttMs === undefined ? {} : { rttMs: this.rttMs }),
      ...(this.capacity === undefined
        ? {}
        : {
            capacity: {
              inFlight: this.capacity.inFlight,
              max: this.capacity.max,
              accepting:
                this.capacity.accepting ??
                this.capacity.inFlight < this.capacity.max,
            },
          }),
      ...(this.canary === undefined ? {} : { canary: { ...this.canary } }),
      ...(this.platform === undefined
        ? {}
        : { platform: { ...this.platform } }),
    };
  }
}
