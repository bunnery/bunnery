/**
 * The types of `@bunnery/nest/security`'s partner verification.
 */

/** What `@PartnerRoute()` records on a route or a controller. */
export interface PartnerRouteMetadata {
  /**
   * Components every partner call's signature must cover there, besides
   * the client's own. Empty for none.
   */
  readonly components: readonly string[];
}
