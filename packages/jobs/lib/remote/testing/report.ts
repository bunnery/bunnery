import type {
  ConformanceCheck,
  ConformanceReport,
} from "../../provider/testing/report";
import { renderChecklist } from "../../provider/testing/report";
import { WORKER_PROTOCOL_VERSION } from "../constants";

/**
 * A remote executor's conformance report: the provider kit's report, with
 * the protocol versions in place of the provider API's.
 */
export interface RemoteConformanceReport extends Pick<
  ConformanceReport,
  "subject" | "checks" | "ok" | "toMarkdown"
> {
  /** The protocol versions the executor's handshake listed, and the one this build speaks. */
  readonly protocol: {
    /** What the executor's handshake said it speaks; empty when it never answered one. */
    readonly declared: readonly number[];
    /** What this build of @bunnery/jobs speaks. */
    readonly host: number;
  };
}

/** Internal: builds a remote report from its checks. */
export function buildRemoteReport(
  /** The executor, as its handshake names it, or its URL's origin. */
  subject: string,
  /** The versions its handshake listed. */
  declared: readonly number[],
  /** The checks, in order. */
  checks: readonly ConformanceCheck[],
): RemoteConformanceReport {
  const frozen = Object.freeze(
    checks.map((check) => Object.freeze({ ...check })),
  );
  const ok = frozen.every(
    (check) => check.level !== "must" || check.status !== "fail",
  );
  const protocol = Object.freeze({
    declared: Object.freeze([...declared]),
    host: WORKER_PROTOCOL_VERSION,
  });
  return Object.freeze({
    subject,
    protocol,
    checks: frozen,
    ok,
    toMarkdown: () =>
      renderChecklist(
        subject,
        [
          "Tested over the protocol from outside: passing means the executor answered every request below as the protocol requires, not that @bunnery/jobs has reviewed it.",
          `Protocol versions: declared ${declared.length === 0 ? "none" : declared.join(", ")}; host ${WORKER_PROTOCOL_VERSION}.`,
        ],
        frozen,
        ok,
      ),
  });
}
