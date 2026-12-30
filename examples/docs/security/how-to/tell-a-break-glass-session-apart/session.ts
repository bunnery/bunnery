import { SECURITY_ROLES } from "@bunnery/security/control/contract";
import { z } from "zod";

// What GET /operators/me answers, as far as this app reads it.
const MeSchema = z.object({
  id: z.string(),
  roles: z.array(
    z.object({
      role: z.enum(SECURITY_ROLES),
      scope: z.string(),
      source: z.enum(["binding", "owners"]),
    }),
  ),
  breakGlass: z.boolean(),
});
export type Me = z.infer<typeof MeSchema>;

// Asks the control plane who the caller is.
export async function whoAmI(
  api: string,
  headers: Record<string, string>,
): Promise<Me> {
  const response = await fetch(`${api}/operators/me`, { headers });
  if (!response.ok) {
    throw new Error(`GET /operators/me answered ${response.status}`);
  }
  return MeSchema.parse(await response.json());
}

// What a dashboard's header says about the session.
export function describe(me: Me): string {
  // breakGlass first: its roles are empty, yet it acts as an owner.
  if (me.breakGlass) {
    return "break-glass session, acting as owner on global";
  }
  if (me.roles.length === 0) return "no roles";
  return me.roles.map((role) => `${role.role} on ${role.scope}`).join(", ");
}
