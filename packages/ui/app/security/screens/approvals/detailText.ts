/** One approval's text. */
import { defineMessages } from "../../../kit/i18n";

/** An approval's detail messages. */
export const APPROVAL_DETAIL_TEXT = defineMessages("security.approvalDetail", {
  /** The link back to the approvals list, and the breadcrumb's. */
  approvals: "Approvals",
  /** The spinner's label while the approval loads. */
  loading: "Loading the approval",
  /** The error's title when the approval could not be read. */
  readFailed: "The approval could not be read",
  /** The outcome when the policy changed before the approval, so nothing was published. */
  outcomeStale:
    "Stale: the policy moved on since it was asked, so nothing was published.",
  /** The outcome of an approval. */
  outcomeApproved: "Approved: the change is carried out.",
  /** The outcome of a rejection. */
  outcomeRejected: "Rejected.",
  /** The outcome when the approval changed while it was on screen. */
  outcomeConflict: "The approval changed meanwhile: read it again.",
  /** The outcome when the decision failed; `detail` is the server's explanation. */
  outcomeFailedDetail: "Not decided: {detail}",
  /** The outcome when the decision failed with no explanation. */
  outcomeFailed: "Not decided.",
  /** Why this operator may not decide; `person` is the person behind both the request and the session. */
  overlap:
    "Another operator decides: {person} is behind both this request and your session.",
  /** The decision form's name, read by screen readers. */
  decide: "Decide",
  /** The reason field's label. */
  reason: "Reason (optional)",
  /** The reason field's placeholder: an example reason. */
  reasonExample: "e.g. Checked the diff with the payments team",
  /** The button that closes the review of a change published in an emergency. */
  closeReview: "Close the review",
  /** The button that approves the change. */
  approve: "Approve",
  /** The button that rejects the change. */
  reject: "Reject",
  /** The card of the decision. */
  decision: "Decision",
  /** The page's heading; `change` is what the approval would do and `scope` its scope, as people read it. */
  title: "{change}: {scope}",
  /** The card of the approval's facts. */
  facts: "Facts",
  /** Who asked. */
  askedBy: "Asked by",
  /** Who asked, when it is the operator on screen; the `actor` tag holds their name. */
  askedByYou: "<actor></actor> (you: another operator decides)",
  /** When it was asked. */
  asked: "Asked",
  /** When it expires. */
  expires: "Expires",
  /** Who decided and when. */
  decided: "Decided",
  /** Who decided and when; the `actor` tag holds who decided (their name, else their id), and `at` is when. */
  decidedBy: "by <actor></actor>, {at}",
  /** Who decided, when and why; `reason` is the reason they gave. */
  decidedByReason: "by <actor></actor>, {at}: “{reason}”",
  /** The card of why the change needs a second operator. */
  dangerous: "Why it needs an approval",
  /** The card of the change. */
  change: "The change",
  /** The error's title when the change could not be read. */
  changeReadFailed: "The change could not be read",
  /** The spinner's label while the change loads. */
  readingChange: "Reading the change",
  /** When the change changes nothing. */
  noChange: "It changes nothing.",
  /** What a policy change is compared with when no policy is published. */
  againstNone: "Against no published policy.",
  /** What a policy change is compared with; `version` is the published version it expects. */
  againstVersion: "Against version {version}.",
  /** The estimate button while the estimate runs. */
  estimating: "Estimating…",
  /** The button that estimates the change's impact. */
  estimate: "Estimate impact",
  /** The error's title when the estimate failed. */
  estimateFailed: "The estimate failed",
  /** The viewer of a change's summary, read by screen readers. */
  summary: "Summary",
});
