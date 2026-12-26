import type { User } from "./user.interface";

/** Session cookies and their users: in a real app, your sign-in's store. */
const sessions = new Map<string, User>([
  ["sid-ada", { id: 1, name: "Ada" }],
  ["sid-grace", { id: 2, name: "Grace" }],
]);

/** The user a session cookie belongs to, if any. */
export function findUser(sid: string | undefined) {
  return sid === undefined ? undefined : sessions.get(sid);
}
