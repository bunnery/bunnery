import { z } from "zod";

/** The form's other fields. */
export const documentForm = z.object({ note: z.string().min(1) });

export type DocumentFormDto = z.infer<typeof documentForm>;

/** What a stored document looks like. */
export const storedDocument = z.object({
  name: z.string(),
  type: z.string(),
  size: z.number(),
  note: z.string(),
});

export type StoredDocumentDto = z.infer<typeof storedDocument>;
