import { z } from "zod";

/** The sender's public key, as register-sender.ts stored it. */
export const StoredKey = z.object({ keyId: z.string(), x: z.string() });
