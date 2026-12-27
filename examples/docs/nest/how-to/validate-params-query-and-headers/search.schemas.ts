import { z } from "zod";

/** The shop's name, from the path. */
export const Params = z.object({
  shop: z.string().regex(/^[a-z-]+$/),
});

/** What to search for, and which page of results. */
export const Query = z.object({
  q: z.string().min(2),
  page: z.coerce.number().int().min(1).default(1),
});

/** The version of the API the caller was written for. */
export const Headers = z.object({
  "x-api-version": z.enum(["1", "2"]),
});

/** The visitor's currency, kept in a cookie. */
export const Cookies = z.object({
  currency: z.enum(["EUR", "USD"]).default("EUR"),
});
