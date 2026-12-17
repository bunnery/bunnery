import { channelContract } from "@bunnery/contract";
import { z } from "zod";

const Message = z.object({ text: z.string() });

export const support = channelContract({
  path: "/support",
  receives: { say: Message },
  sends: { said: Message },
  encrypted: true,
});
