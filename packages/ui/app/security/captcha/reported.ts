/**
 * The CAPTCHA providers the agents report in their heartbeats, gathered
 * per provider name: what it is and what its answers carry (so the policy
 * editor offers it and checks a rule against it), and its breaker across
 * the processes that report it (each process keeps its own). Never a site
 * key or a secret: the heartbeat carries none.
 */
import type { Routes } from "../api/routes.gen";

/** An agent as the API returns it. */
type AgentDto = Routes["GET /agents"]["responses"][200]["items"][number];

/** One provider as one agent reports it. */
export type AgentCaptchaProvider = NonNullable<
  NonNullable<AgentDto["reported"]>["captcha"]
>["providers"][number];

/** A breaker's state, from the best to the worst. */
export type ProviderState = AgentCaptchaProvider["state"];

/** A provider gathered over the agents that report it. */
export interface ReportedProvider {
  /** Its name in the services' `captchaProviders()`. */
  readonly provider: string;
  /** What it is (`recaptcha`, `turnstile`, `pow`, …), as the newest report says. */
  readonly kind: string;
  /** Whether its answers carry a score. */
  readonly score: boolean;
  /** Whether its answers name the widget's action. */
  readonly action: boolean;
  /** The worst breaker state among the reports: `down`, then `trial`, then `up`. */
  readonly state: ProviderState;
  /** How many reporting processes hold it in each state. */
  readonly states: Readonly<Record<ProviderState, number>>;
  /** The most unavailable answers in a row any process saw. */
  readonly failures: number;
  /** The latest time a down process tries it again, epoch ms; `null` when none is down. */
  readonly downUntil: number | null;
  /** When any process last saw it fail, epoch ms; `null` never. */
  readonly lastUnavailableAt: number | null;
  /** The error code of that newest failure. */
  readonly lastError: string | undefined;
  /** The services whose agents report it, sorted. */
  readonly services: readonly string[];
  /** How many agents report it. */
  readonly agents: number;
}

/**
 * The providers `agents` report, gathered by name and sorted by it; only
 * `service`'s agents when it is given. A revoked agent's last report is
 * left out.
 */
export function reportedProviders(
  agents: readonly AgentDto[],
  service?: string,
): ReportedProvider[] {
  const gathered = new Map<
    string,
    {
      kind: string;
      score: boolean;
      action: boolean;
      seen: number;
      states: Record<ProviderState, number>;
      failures: number;
      downUntil: number | null;
      lastUnavailableAt: number | null;
      lastError: string | undefined;
      services: Set<string>;
      agents: number;
    }
  >();
  for (const agent of agents) {
    if (service !== undefined && agent.service !== service) continue;
    if (agent.revokedAt !== null) continue;
    const seen = agent.lastSeen ?? 0;
    for (const p of agent.reported?.captcha?.providers ?? []) {
      let entry = gathered.get(p.provider);
      if (entry === undefined) {
        entry = {
          kind: p.kind,
          score: p.score,
          action: p.action,
          seen,
          states: { up: 0, trial: 0, down: 0 },
          failures: 0,
          downUntil: null,
          lastUnavailableAt: null,
          lastError: undefined,
          services: new Set(),
          agents: 0,
        };
        gathered.set(p.provider, entry);
      } else if (seen > entry.seen) {
        entry.kind = p.kind;
        entry.score = p.score;
        entry.action = p.action;
        entry.seen = seen;
      }
      entry.states[p.state] += 1;
      entry.failures = Math.max(entry.failures, p.failures);
      if (p.state === "down" && p.downUntil !== null) {
        entry.downUntil = Math.max(entry.downUntil ?? 0, p.downUntil);
      }
      if (
        p.lastUnavailableAt !== null &&
        p.lastUnavailableAt >= (entry.lastUnavailableAt ?? 0)
      ) {
        entry.lastUnavailableAt = p.lastUnavailableAt;
        entry.lastError = p.lastError;
      }
      entry.services.add(agent.service);
      entry.agents += 1;
    }
  }
  return [...gathered]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([provider, entry]) => {
      const states = entry.states;
      const state: ProviderState =
        states.down > 0 ? "down" : states.trial > 0 ? "trial" : "up";
      return {
        provider,
        kind: entry.kind,
        score: entry.score,
        action: entry.action,
        state,
        states,
        failures: entry.failures,
        downUntil: entry.downUntil,
        lastUnavailableAt: entry.lastUnavailableAt,
        lastError: entry.lastError,
        services: [...entry.services].sort(),
        agents: entry.agents,
      };
    });
}
