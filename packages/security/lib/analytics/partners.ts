/**
 * `partnerVerification({ record })`'s analytics: each partner event
 * counted, and each refusal and new address kept as a security event.
 */
import type { PartnerEvent } from "../partners/types";
import type { AnalyticsRecorder } from "./recorder";
import type { Redactor } from "./redact";
import type { EventRing } from "./ring";
import { ANALYTICS_METRICS } from "./recorder";
import { offerToRing } from "./ring";

/** What {@link analyticsPartnerHook} feeds. */
export interface AnalyticsPartnerHookOptions {
  /** The counters: `partners.refused`, `partners.requests` and `partners.new-address`. */
  readonly recorder: Pick<AnalyticsRecorder, "count">;
  /**
   * The events: each refusal as a `block` under the rule
   * `partner:<code>`, each new address as a `log` under
   * `partner:new-address`, filed under the address key, with the client,
   * its partner, the code and the reason in the event's `sample.partner`.
   * The ring's caps apply. Default: no events, only counters.
   */
  readonly ring?: EventRing;
  /** The redaction of each event's method and path, kept in its sample. Default: no method or path kept. */
  readonly redactor?: Redactor;
}

/** The client dimension of an event before its client was known. */
const NO_CLIENT = "(none)";

/**
 * `partnerVerification({ record })`'s analytics: each refusal counted
 * under `partners.refused { client, code }`, each verified call and
 * each client the token endpoint authenticated under
 * `partners.requests { client, key, endpoint }` (the key id of the
 * credential that matched, `(none)` for an unsigned call; the endpoint
 * `requests` for a call, `token` for the token endpoint), each new address under
 * `partners.new-address { client, kind: "ip", subject }`; refusals and new
 * addresses also offered to the event ring.
 *
 * ```ts
 * const partners = partnerVerification({
 *   …,
 *   record: analyticsPartnerHook({ recorder, ring, redactor }),
 * });
 * ```
 */
export function analyticsPartnerHook(
  options: AnalyticsPartnerHookOptions,
): (event: PartnerEvent) => void {
  const { recorder, ring, redactor } = options;
  return (event) => {
    const client = event.client ?? NO_CLIENT;
    if (event.type === "partner.request") {
      recorder.count(
        ANALYTICS_METRICS.partnersRequests,
        { client, key: event.keyId ?? NO_CLIENT, endpoint: event.endpoint },
        1,
        event.at,
      );
      return;
    }
    const refused = event.type === "partner.refused";
    if (refused)
      recorder.count(
        ANALYTICS_METRICS.partnersRefused,
        { client, code: event.code ?? NO_CLIENT },
        1,
        event.at,
      );
    else
      recorder.count(
        ANALYTICS_METRICS.partnersNewAddress,
        { client, kind: "ip", subject: event.addressKey },
        1,
        event.at,
      );
    if (ring === undefined) return;
    const action = refused ? "block" : "log";
    const rule = refused
      ? `partner:${event.code ?? "refused"}`
      : "partner:new-address";
    const partner = {
      endpoint: event.endpoint,
      ...(event.client === undefined ? {} : { client: event.client }),
      ...(event.partner === undefined ? {} : { partner: event.partner }),
      ...(event.code === undefined ? {} : { code: event.code }),
      ...(event.reason === undefined ? {} : { reason: event.reason }),
      ...(event.keyId === undefined ? {} : { keyId: event.keyId }),
    };
    const request =
      redactor === undefined
        ? {}
        : redactor.sample({ method: event.method, path: event.path });
    offerToRing(
      ring,
      {
        action,
        hits: [{ rule, action }],
        subject: event.addressKey === "" ? {} : { ip: event.addressKey },
      },
      {
        at: event.at,
        ...(event.status === undefined ? {} : { status: event.status }),
        sample: { ...request, partner },
      },
    );
  };
}
