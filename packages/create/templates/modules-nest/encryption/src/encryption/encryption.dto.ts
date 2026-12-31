import { z } from "zod";

/** What `POST /secure/echo` takes, and answers. */
export const MessageDto = z.object({ text: z.string().min(1).max(1000) });

/** What `POST /secure/echo` takes, and answers. */
export type Message = z.infer<typeof MessageDto>;

/** What `GET /encryption-keys` answers: the public keys a client encrypts with, the current one first. */
export const PublicKeysDto = z.object({ publicKeys: z.array(z.string()) });

/** What `GET /encryption-keys` answers. */
export type PublicKeys = z.infer<typeof PublicKeysDto>;
