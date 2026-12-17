/** What the support gateways take and send. */
import { z } from "zod";

/** One message of a customer. */
export const say = z.object({ text: z.string().min(1) });

export type SayDto = z.infer<typeof say>;

/** What a gateway sends, by event. */
export const sends = {
  said: z.object({ text: z.string() }),
  news: z.object({ text: z.string() }),
} as const;
