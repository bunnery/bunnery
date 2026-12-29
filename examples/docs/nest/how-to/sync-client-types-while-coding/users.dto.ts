import { z } from "zod";

/** A user, as the API answers it. */
export const user = z.object({ id: z.string(), name: z.string() });

export type UserDto = z.infer<typeof user>;
