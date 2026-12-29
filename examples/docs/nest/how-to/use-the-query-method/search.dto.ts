import { z } from "zod";

/** What a search asks: too much to fit in a URL. */
export const search = z.object({
  /** Words the product's name contains. */
  words: z.array(z.string().min(1)).min(1),
  /** The highest price, in cents. */
  maxPrice: z.number().int().positive().optional(),
});

export type SearchDto = z.infer<typeof search>;
