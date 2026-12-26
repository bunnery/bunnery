import { z } from "zod";

/** What `POST /login` takes. */
export const LoginDto = z.object({
  email: z.email(),
  password: z.string().min(1).max(1024),
});
