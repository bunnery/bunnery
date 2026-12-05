import type { BunRequest } from "@kingsleyweb/bun-common";

// Your app's own check of who is signed in.
declare function rolesOf(req: BunRequest): Promise<string[]>;

export async function authorize(
  req: BunRequest,
  { mutation }: { mutation: boolean },
) {
  const roles = await rolesOf(req);
  // Everyone on the team may look; admins may change.
  const needed = mutation ? "jobs:admin" : "jobs:read";
  return roles.includes(needed);
}
