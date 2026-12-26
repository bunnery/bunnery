import { z } from "zod";

/** The name `GET /hello/:name` greets. */
export const HelloParamsDto = z.object({ name: z.string().min(1).max(64) });

/** The name `GET /hello/:name` greets. */
export type HelloParams = z.infer<typeof HelloParamsDto>;

/** Whether to shout the greeting. */
export const HelloQueryDto = z.object({
  shout: z.enum(["true", "false"]).optional(),
});

/** Whether to shout the greeting. */
export type HelloQuery = z.infer<typeof HelloQueryDto>;

/** A greeting. */
export const GreetingDto = z.object({ message: z.string() });

/** A greeting. */
export type Greeting = z.infer<typeof GreetingDto>;
