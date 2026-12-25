/** What the defended sign-in app is built from. */
import type { authSignInProfiles } from "@bunnery/auth/security";
import type { defendedAuth } from "./defended.service";

/** The app's parts, and the two ways it can be put together. */
export interface DefendedAppOptions {
  /** The app's own `betterAuth()` instance. */
  auth: ReturnType<typeof defendedAuth>;
  /** What `authSignInProfiles(auth)` returned: its `identify` goes to `SecurityModule`. */
  signIn: ReturnType<typeof authSignInProfiles>;
  /** Imports `AuthModule` before `SecurityModule` (true) or after. Either works. */
  authFirst: boolean;
  /** The private keys, to encrypt better-auth's routes; unset, they are plain. */
  keys?: string;
}
