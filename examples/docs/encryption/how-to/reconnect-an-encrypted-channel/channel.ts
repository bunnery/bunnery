import { channelContract } from "@bunnery/contract";
import { z } from "zod";

const Payment = z.object({
  id: z.string(),
  amount: z.number().int().positive(),
});
const Paid = z.object({
  id: z.string(),
  charges: z.number(),
});

export const payments = channelContract({
  path: "/payments",
  receives: { pay: Payment },
  sends: { paid: Paid },
  replies: { pay: "paid" },
  encrypted: true,
});
