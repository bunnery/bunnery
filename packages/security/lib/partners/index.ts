/**
 * `./partners`: verifying partners' calls to an API. Each OAuth client of a
 * partner has four settings (how it authenticates at the token endpoint,
 * whether its calls are signed, what its tokens are bound to, and the
 * addresses it may call from), read from a callback on every call, and
 * checked in a fixed order with a problem code per failure.
 *
 * - {@link partnerVerification}: the checks, as middleware (`requests()`),
 *   and the token endpoint's client authentication (`tokenEndpoint()`,
 *   `authenticateClient()`);
 * - {@link issueClientSecret}: a new client secret, and its hash to store;
 * - {@link partnerRegistry}: clients and settings kept in a security store,
 *   and {@link rotateCredentials} for a rotation with an overlap;
 * - {@link partnerOf}: what was verified about a call, for handlers;
 * - {@link partnerClientSchema}: a partner client's rules, as a Standard
 *   Schema.
 */
export { partnerRegistry, rotateCredentials } from "./registry";
export { issueClientSecret } from "./secret";
export { partnerClientSchema } from "./validate";
export { partnerOf, partnerVerification } from "./verification";
export type {
  AuthenticatedClient,
  ClientAuthentication,
  Ed25519PublicJwk,
  IssuedClientSecret,
  PartnerChange,
  PartnerClient,
  PartnerEvent,
  PartnerProblem,
  PartnerRegistry,
  PartnerRegistryOptions,
  PartnerSettings,
  PartnerToken,
  PartnerVerification,
  PartnerVerificationOptions,
  PartnerWrite,
  TokenRefusal,
  UnreadablePartnerSecret,
  VerifiedPartner,
} from "./types";
