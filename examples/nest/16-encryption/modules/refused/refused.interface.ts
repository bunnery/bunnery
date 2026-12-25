/** What a refused app is built from. */
import type { Type } from "@nestjs/common";

/** The private keys, and the gateways or controllers the app holds. */
export interface RefusedAppOptions {
  /** The private keys, as `EncryptionModule.forRoot({ keys })` takes them. */
  keys: string;
  /** The gateways the app provides. */
  gateways?: Type[];
  /** The controllers the app holds. */
  controllers?: Type[];
}
