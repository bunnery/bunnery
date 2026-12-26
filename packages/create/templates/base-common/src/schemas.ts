import { z } from "zod";

/** An error answer: what went wrong, in one sentence. */
export const Problem = z.object({ error: z.string() });

/**
 * What a request that fails validation gets back: one issue per problem,
 * naming the part of the request (`params`, `query`, `body`) and the field.
 */
export const Invalid = z.object({
  error: z.string(),
  issues: z.array(
    z.object({ target: z.string(), path: z.string(), message: z.string() }),
  ),
});
