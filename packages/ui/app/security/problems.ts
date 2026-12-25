/**
 * The security UI's words for the management API's problem codes: one
 * heading per code, typed against the API's contract, so a code added there
 * does not compile here until it has words. The API answers in English (a
 * title by status, and a detail), so these are shown in every other
 * language, each translated like any message, and in English the API's own
 * title and detail are. Never bundled: a translation reaches the page in its
 * language's chunk, looked up by `useDescribeSecurityProblems`
 * (`problemWords.ts`).
 */
import type { SecurityApiErrorCode } from "@bunnery/security/control/contract";
import { defineMessages } from "../kit/i18n/define";

/** See the module's description. */
export const SECURITY_PROBLEMS = defineMessages("security.problems", {
  /** The heading when the API refuses a request it cannot read (`400 invalid_request`). */
  invalid_request: "The request was not valid",
  /** The heading when the operator is not signed in (`401 unauthenticated`). */
  unauthenticated: "Sign-in required",
  /** The heading when the operator lacks the permission (`403 forbidden`). */
  forbidden: "Not allowed",
  /** The heading when the API refused a request without its cross-site check (`403 csrf`). */
  csrf: "Cross-site request refused",
  /** The heading when the action needs the operator to confirm who they are again (`401 step_up_required`). */
  step_up_required: "Confirm it's you",
  /** The heading when what was asked for does not exist (`404 not_found`). */
  not_found: "Not found",
  /** The heading when something changed since the screen read it (`409 conflict`). */
  conflict: "Changed since you opened it",
  /** The heading when a policy does not compile (`422 invalid_policy`). */
  invalid_policy: "The policy is not valid",
  /** The heading when the configuration is locked against changes (`423 locked`). */
  locked: "Locked",
  /** The heading when a dangerous change needs to be confirmed (`428 confirmation_required`). */
  confirmation_required: "Confirmation needed",
  /** The heading when a change needs a second operator's approval (`approval_required`). */
  approval_required: "Approval needed",
  /** The heading when an approval was already decided or expired (`approval_closed`). */
  approval_closed: "This approval is closed",
  /** The heading when an operator tries to approve their own change (`self_approval`). */
  self_approval: "You can't approve your own change",
  /** The heading when an operator acts for another and the action does not allow it (`acting_on_behalf`). */
  acting_on_behalf: "Not allowed on someone else's behalf",
  /** The heading when the operator's session has ended (`session_expired`). */
  session_expired: "Your session has ended",
  /** The heading when the operator's session was locked for being idle (`session_locked`). */
  session_locked: "Your session is locked",
  /** The heading when unlocking the session failed (`422 unlock_failed`). */
  unlock_failed: "That didn't unlock the session",
  /** The heading when nothing changed (`not_modified`). */
  not_modified: "Nothing changed",
  /** The heading when the audit log cannot be written, so changes are refused (`audit_unavailable`). */
  audit_unavailable: "The audit log is unavailable",
  /** The heading when break-glass access is locked (`break_glass_locked`). Break-glass: emergency access without the usual sign-in. */
  break_glass_locked: "Break-glass access is locked",
  /** The heading when the request body is over the API's limit (`413 too_large`). */
  too_large: "The request is too large",
  /** The heading when the request body's encoding is not one the API reads (`415 unsupported_encoding`). */
  unsupported_encoding: "Unsupported encoding",
  /** The heading when the operator sends too many requests (`429 rate_limited`). */
  rate_limited: "Too many requests",
  /** The heading when a certificate source is still used by partner clients (`409 partner_certificate_source_in_use`). */
  partner_certificate_source_in_use:
    "Partners still use this certificate source",
  /** The heading when the API failed (`500 internal`). */
  internal: "The security API failed",
  /** The heading of a failed call that got no answer: offline, or the API is down. */
  NETWORK_ERROR: "The security API could not be reached",
  /** The heading for an HTTP error the API did not explain (a proxy's, say); its status is shown beside it. */
  HTTP: "The request failed",
}) satisfies {
  readonly messages: Readonly<
    Record<SecurityApiErrorCode | "NETWORK_ERROR" | "HTTP", string>
  >;
};
