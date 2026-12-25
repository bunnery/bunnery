/** The better-auth instance the defended sign-in app runs. */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { sharedOptions } from "../../../shared/auth";

/**
 * A better-auth instance on a fresh memory database, its own limiter off:
 * @bunnery/security owns the limits, so a sign-in is not counted twice.
 */
export function defendedAuth() {
  return betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    rateLimit: { enabled: false },
  });
}
