/** What the encrypted sign-in app is built from. */
import type { RouterHandler } from "@bunnery/common";
import type { ExampleAuth } from "../../../shared/auth";

/** The app's parts: the instance, the private keys, and what runs ahead of better-auth. */
export interface SealedAppOptions {
  /** The app's own `betterAuth()` instance. */
  auth: ExampleAuth;
  /** The private keys, as `EncryptionModule.forRoot({ keys })` takes them. */
  keys: string;
  /** Handlers on better-auth's base path, ahead of the decryption. */
  before: RouterHandler[];
}
