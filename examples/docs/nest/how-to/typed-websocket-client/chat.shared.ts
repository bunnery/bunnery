import { channelContract } from "@bunnery/common/contract";
import { z } from "zod";

/** What a visitor sends: a line of at most 200 characters. */
export const Say = z.object({
  text: z.string().min(1).max(200),
});

/** The answer to "say". */
export const SayAck = z.object({ saved: z.literal(true) });

/** What the gateway sends, by event name. */
export const chatEmits = {
  said: z.object({ from: z.string(), text: z.string() }),
} as const;

/** The gateway as a client sees it, both ways. */
export const chat = channelContract({
  path: "/chat",
  receives: { say: Say },
  sends: { ...chatEmits, "say ack": SayAck },
  replies: { say: "say ack" },
});
