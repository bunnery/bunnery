import { z } from "zod";

/** What the page sends. */
export const answer = z.object({ allergies: z.string().min(2) });

export type AnswerDto = z.infer<typeof answer>;
