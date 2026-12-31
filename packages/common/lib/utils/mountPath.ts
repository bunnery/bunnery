/**
 * Joining a mount path and a mounted router's path.
 *
 * The two are URL paths, so they are joined with `node:path`'s POSIX half on
 * every system. `node:path`'s own `join` is the system's: on Windows it
 * joins `/auth` and `/` as `\auth\`, which no route compiler reads, so every
 * router mounted with `use(path, router)` failed to register there. POSIX's
 * `join` gives the same answer on every system: doubled slashes collapse,
 * `.` and `..` are resolved, a trailing slash is kept, and a backslash in a
 * route (a regular expression's `\d`) stays a character.
 *
 * @module
 */
import { posix } from "node:path";

/** A path that ends in one or more slashes. */
const TRAILING_SLASHES = /\/+$/;

/**
 * Joins a mount path and a sub-router's path, as Express matches a mounted
 * router (against what the mount leaves): a path starting with `{` is
 * appended as it is (`/api` + `{/*rest}` is `/api{/*rest}`, where a join
 * would insert a `/` and make the group's slash mandatory). Any other path is
 * joined as a URL path, the same on every system (`/auth` + `/` is `/auth/`).
 * Called when a router is mounted, never per request.
 *
 * @param mount The path the router is mounted at (`use(mount, router)`).
 * @param sub   A route's path, or a group's, inside the mounted router.
 * @returns The path the route answers at, with `/` between its segments.
 */
export function joinMountPath(mount: string, sub: string): string {
  if (sub.startsWith("{")) {
    return mount.replace(TRAILING_SLASHES, "") + sub;
  }
  return posix.join(mount, sub);
}
