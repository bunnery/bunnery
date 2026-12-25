/**
 * The client certificate as the route stage reads it: its thumbprint, from
 * `clientCertificate(req)` of `@bunnery/common/mtls`, and only while the
 * engine's policy recognises a service by its certificate. A policy that
 * names none reads nothing, so certificates cost nothing until one is named.
 */
import type { BunRequest } from "@bunnery/common";
import { clientCertificate } from "@bunnery/common/lib/mtls/certificate";
import type { Security } from "../engine/security";
import type { CompiledPolicy } from "../policy/compile";
import { policyInternals } from "../policy/compile";

/**
 * Where the thumbprint is read: a member, so a test can watch it. The
 * listener's certificate (`mtls()` on the adapter) has no thumbprint, so it
 * matches no service.
 */
export const certificateSource = {
  /** The believed client certificate's thumbprint, or `undefined`. */
  thumbprint(req: BunRequest): string | undefined {
    return clientCertificate(req)?.thumbprint;
  },
};

/**
 * Whether `security`'s current policy names a service certificate, worked
 * out once per policy: the policy can change (`load()`, a followed store).
 */
export function certificatesNeeded(
  security: Pick<Security<BunRequest>, "policy">,
): () => boolean {
  let seen: CompiledPolicy | undefined;
  let needed = false;
  return () => {
    const policy = security.policy;
    if (policy !== seen) {
      seen = policy;
      needed = policyInternals(policy).serviceCertificates.size > 0;
    }
    return needed;
  };
}
