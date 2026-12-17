import { channelContract } from "@bunnery/contract";
import { z } from "zod";

const Message = z.object({ text: z.string() });

export const support = channelContract({
  path: "/support/:ticket",
  receives: { say: Message },
  sends: { said: Message },
  replies: { say: "said" },
  encrypted: true,
});
