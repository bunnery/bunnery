/** A session record whose token is cleared on some paths. */
export interface Session {
  id: number;
  user: string;
  token?: string | undefined;
  expires: number;
}
/** Sessions that are never cleared, read on every call too. */
export const KEPT: Session[] = [
  { id: 1, user: "ada", token: "t1", expires: 10 },
  { id: 2, user: "bob", token: "t2", expires: 20 },
  { id: 3, user: "cy", token: undefined, expires: 30 },
  { id: 4, user: "dee", token: "t4", expires: 40 },
];
export function read(s: Session): number {
  return s.id + s.user.length + (s.token?.length ?? 0) + s.expires;
}
