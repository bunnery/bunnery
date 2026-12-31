import type { BunRequest } from "@bunnery/nest";

/** API tokens and their accounts: in your app, your sign-in. */
const accounts = new Map([
  ["token-ada", "acct-ada"],
  ["token-grace", "acct-grace"],
]);

/** Whose keys a request's are: the account its token names. */
export function accountOf(req: BunRequest) {
  const token = req.get("authorization")?.replace(/^Bearer /, "");
  return token ? accounts.get(token) : undefined;
}
