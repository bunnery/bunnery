import { z } from "zod";

/** Who is signed in, as `GET /me` answers it. */
export const MeDto = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
});

/** Who is signed in. */
export type Me = z.infer<typeof MeDto>;

/** A refusal for want of a session. */
export const SessionProblemDto = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number(),
  code: z.string(),
  detail: z.string().optional(),
});
