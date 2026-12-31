import { z } from "zod";

/** What `GET /health` answers while the app is up. */
export const HealthDto = z.object({ ok: z.literal(true) });

/** What `GET /health` answers. */
export type Health = z.infer<typeof HealthDto>;

/** An error answer: what went wrong, in one sentence. */
export const ProblemDto = z.object({ error: z.string() });

/**
 * What a request that fails validation gets back: one issue per problem,
 * naming the part of the request (`params`, `query`, `body`) and the field.
 */
export const InvalidDto = z.object({
  error: z.string(),
  issues: z.array(
    z.object({ target: z.string(), path: z.string(), message: z.string() }),
  ),
});
