import { z } from "zod";

/** A user, as the API answers it. */
export const User = z
  .object({ id: z.number(), name: z.string() })
  .meta({ id: "User" });

/** What a new user is sent as. */
export const NewUser = z.object({ name: z.string().min(1) });

/** The id in `/users/:id`. */
export const UserParams = z.object({ id: z.coerce.number() });

/** The body of a 404. */
export const Problem = z
  .object({ message: z.string(), code: z.string() })
  .meta({ id: "Problem" });
