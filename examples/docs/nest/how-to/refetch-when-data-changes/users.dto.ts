import { z } from "zod";

/** A user, as the API answers it. */
export const user = z.object({ id: z.string(), name: z.string() });

export type UserDto = z.infer<typeof user>;

/** A new name for a user. */
export const rename = z.object({ name: z.string().min(1) });

export type RenameDto = z.infer<typeof rename>;

/** The id in the path. */
export const idParams = z.object({ id: z.string() });

export type IdParamsDto = z.infer<typeof idParams>;
