/** The request as the payments routes see it, once the guard has run. */
import type { BunRequest } from "@bunnery/common";

/** A request whose caller `UserGuard` recognised from the `x-user` header. */
export type AuthedRequest = BunRequest & {
  /** The caller's id; absent when the request named no user. */
  user?: string;
};
