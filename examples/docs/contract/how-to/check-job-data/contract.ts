import { z } from "zod";

// The receipt job's rules, shared by the code that adds
// receipts and the worker that sends them.
export const receipt = {
  data: z.object({
    to: z.email(),
    total: z.number().positive(),
  }),
  result: z.object({ messageId: z.string().min(1) }),
};
