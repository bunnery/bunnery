/**
 * `SummonPolicy.requireIsolation` against `SummonCapabilities.isolation`:
 * the ranks, the reading of a requirement, and what a facet falls short of.
 * Internal.
 */

import type {
  IsolationBoundary,
  IsolationEgress,
  SummonIsolation,
} from "../provider/define";
import { ConfigError } from "../shared/errors";
import type { SummonPolicy } from "./types";

/** Each boundary's rank, weakest first; `microvm` and `vm` rank the same. */
const BOUNDARY_RANK: Readonly<Record<IsolationBoundary, number>> = {
  none: 0,
  container: 1,
  gvisor: 2,
  microvm: 3,
  vm: 3,
};

/** Each egress's openness, strictest first. */
const EGRESS_RANK: Readonly<Record<IsolationEgress, number>> = {
  none: 0,
  restricted: 1,
  open: 2,
};

/** What a facet that declares no isolation is taken to have. */
export const NO_ISOLATION: SummonIsolation = {
  boundary: "none",
  perJob: false,
  egress: "open",
};

/** A requirement read into one shape. */
export interface IsolationRequirement {
  /** The weakest boundary accepted. */
  boundary: IsolationBoundary;
  /** Whether each job must have a boundary of its own. */
  perJob: boolean;
  /** The most open egress accepted, or `undefined` for any. */
  egress: IsolationEgress | undefined;
}

/** Whether `value` is one of `ranks`' keys. */
function isRanked<T extends string>(
  ranks: Readonly<Record<T, number>>,
  value: unknown,
): value is T {
  return typeof value === "string" && Object.hasOwn(ranks, value);
}

/** The boundaries, for a message. */
const BOUNDARIES = Object.keys(BOUNDARY_RANK).join(", ");

/** The egress values, for a message. */
const EGRESSES = Object.keys(EGRESS_RANK).join(", ");

/**
 * Reads `requireIsolation`: `undefined` when it asks for nothing.
 *
 * @throws {ConfigError} for a value of the wrong shape.
 */
export function readIsolationRequirement(
  value: SummonPolicy["requireIsolation"] | undefined,
): IsolationRequirement | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    if (!isRanked(BOUNDARY_RANK, value)) {
      throw new ConfigError(
        `requireIsolation must be one of ${BOUNDARIES}, or { boundary, perJob?, egress? }`,
        { requireIsolation: value },
      );
    }
    return { boundary: value, perJob: false, egress: undefined };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(
      `requireIsolation must be one of ${BOUNDARIES}, or { boundary, perJob?, egress? }`,
      { requireIsolation: String(value) },
    );
  }
  for (const key of Object.keys(value)) {
    if (key !== "boundary" && key !== "perJob" && key !== "egress") {
      throw new ConfigError(
        `requireIsolation has an unknown key "${key}": it takes boundary, perJob and egress`,
        { key },
      );
    }
  }
  if (!isRanked(BOUNDARY_RANK, value.boundary)) {
    throw new ConfigError(
      `requireIsolation.boundary must be one of ${BOUNDARIES}`,
      { boundary: String(value.boundary) },
    );
  }
  if (value.perJob !== undefined && typeof value.perJob !== "boolean") {
    throw new ConfigError("requireIsolation.perJob must be a boolean", {
      perJob: String(value.perJob),
    });
  }
  if (value.egress !== undefined && !isRanked(EGRESS_RANK, value.egress)) {
    throw new ConfigError(
      `requireIsolation.egress must be one of ${EGRESSES}`,
      { egress: String(value.egress) },
    );
  }
  return {
    boundary: value.boundary,
    perJob: value.perJob === true,
    egress: value.egress,
  };
}

/**
 * What `declared` falls short of in `required`, one phrase each, in
 * boundary, per-job, egress order; empty when it meets it. A declared value
 * this build does not know counts as the weakest: a facet's typo never
 * passes a requirement.
 */
export function isolationShortfall(
  declared: SummonIsolation,
  required: IsolationRequirement,
): string[] {
  const missing: string[] = [];
  const boundary = isRanked(BOUNDARY_RANK, declared.boundary)
    ? BOUNDARY_RANK[declared.boundary]
    : -1;
  if (boundary < BOUNDARY_RANK[required.boundary]) {
    missing.push(
      `a "${required.boundary}" boundary (it declares "${String(declared.boundary)}")`,
    );
  }
  if (required.perJob && declared.perJob !== true) {
    missing.push("a boundary per job (its jobs share one)");
  }
  const egress = isRanked(EGRESS_RANK, declared.egress)
    ? EGRESS_RANK[declared.egress]
    : Infinity;
  if (required.egress !== undefined && egress > EGRESS_RANK[required.egress]) {
    missing.push(
      `egress "${required.egress}" or stricter (it declares "${String(declared.egress)}")`,
    );
  }
  return missing;
}
