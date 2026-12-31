import { z } from "zod";

/** What the server stored when the partner signed up. */
export const StoredPartner = z.object({
  x: z.string(),
  credential: z.object({ keyId: z.string(), sha256: z.string() }),
});
