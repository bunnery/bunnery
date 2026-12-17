/**
 * The encryption page's two WebSocket channels, the same but for `encrypted`.
 * The browser imports this file too, so it holds no server code and no key.
 */
import { channelContract } from "@bunnery/contract";
import { z } from "zod";

/** Where the page and its routes are. */
export const ENCRYPTION_BASE = "/playground/encryption";

/** The most characters that a message may have. */
export const MAX_NOTE = 500;

/** A message, either way. */
const Message = z.object({ text: z.string().min(1).max(MAX_NOTE) });

/** What both channels carry. */
const messages = {
  receives: { say: Message },
  sends: { said: z.object({ text: z.string() }) },
  replies: { say: "said" },
} as const;

/** The channel in plain text: the control. */
export const openRoom = channelContract({
  ...messages,
  path: `${ENCRYPTION_BASE}/wire/open/:id`,
});

/** The encrypted channel. */
export const sealedRoom = channelContract({
  ...messages,
  path: `${ENCRYPTION_BASE}/wire/sealed/:id`,
  encrypted: true,
});
