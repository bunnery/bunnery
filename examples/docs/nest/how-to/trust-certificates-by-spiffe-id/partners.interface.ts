import { z } from "zod";

/** The registry, as partners.json holds it: thumbprints by what they may do. */
export const Registry = z.object({ invoices: z.array(z.string()) });
