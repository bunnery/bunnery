import { z } from "zod";

/** What the `sendWelcome` job takes: the address to welcome. */
export const WelcomeDto = z.object({ email: z.email() });

/** What the `sendWelcome` job takes. */
export type Welcome = z.infer<typeof WelcomeDto>;

/** What a finished `sendWelcome` job answers: the address it welcomed. */
export const WelcomedDto = z.object({ sentTo: z.string() });

/** What a finished `sendWelcome` job answers. */
export type Welcomed = z.infer<typeof WelcomedDto>;

/** What `POST /welcome` answers: the id of the job it added. */
export const AddedDto = z.object({ id: z.string() });

/** What `POST /welcome` answers. */
export type Added = z.infer<typeof AddedDto>;

/** The job `GET /welcome/:id` reads. */
export const JobParamsDto = z.object({ id: z.string().min(1).max(200) });

/** The job `GET /welcome/:id` reads. */
export type JobParams = z.infer<typeof JobParamsDto>;

/** A job's state, as `GET /welcome/:id` answers it. */
export const JobStatusDto = z.object({
  id: z.string(),
  state: z.enum([
    "waiting",
    "delayed",
    "active",
    "completed",
    "failed",
    "dead",
    "waiting-children",
  ]),
  attemptsMade: z.number(),
  result: WelcomedDto.nullable(),
});

/** A job's state, as `GET /welcome/:id` answers it. */
export type JobStatus = z.infer<typeof JobStatusDto>;
