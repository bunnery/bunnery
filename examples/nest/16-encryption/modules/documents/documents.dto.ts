/** What the documents routes answer, as a schema, and its type. */
import { z } from "zod";

/** A stored document. */
export const DocumentDto = z.object({
  name: z.string(),
  type: z.string(),
  size: z.number(),
  note: z.string(),
});
export type StoredDocument = z.infer<typeof DocumentDto>;
