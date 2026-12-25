/**
 * `./partners`: verifying partners' calls to an API. Each OAuth client of a
 * partner has four settings (how it authenticates at the token endpoint,
 * whether its calls are signed, what its tokens are bound to, and the
 * addresses it may call from), read from a callback on every call, and
 * checked in a fixed order with a problem code per failure.
 *
 * - {@link partnerVerification}: the checks, as middleware (`requests()`);
 * - {@link partnerOf}: what was verified about a call, for handlers;
 * - {@link partnerClientSchema}: a partner client's rules, as a Standard
 *   Schema.
 */
export { partnerClientSchema } from "./validate";
export { partnerOf, partnerVerification } from "./verification";
export type {
  Ed25519PublicJwk,
  PartnerClient,
  PartnerProblem,
  PartnerToken,
  PartnerVerification,
  PartnerVerificationOptions,
  VerifiedPartner,
} from "./types";
