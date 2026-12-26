import { z } from "zod";

/** The number `GET /squares/:n` squares. */
export const SquareParamsDto = z.object({
  n: z.coerce.number().int().min(0).max(1_000_000),
});

/** The number `GET /squares/:n` squares. */
export type SquareParams = z.infer<typeof SquareParamsDto>;

/** What `GET /squares/:n` answers: the square, and when it was worked out. */
export const SquareDto = z.object({
  n: z.number(),
  square: z.number(),
  computedAt: z.string(),
});

/** What `GET /squares/:n` answers. */
export type Square = z.infer<typeof SquareDto>;
