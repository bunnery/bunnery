/**
 * `reply<typeof responses>(status, body)`: the body is the one the status
 * declares. Checked by `bun run check`.
 */
import { z } from "zod";
import { reply } from "../lib/validate";

const User = z.object({ id: z.number() });
const Problem = z.object({ code: z.string() });

const responses = {
  200: { content: { "application/json": User } },
  404: Problem,
} as const;

// Each status with its own body.
reply<typeof responses>(200, { id: 1 });
reply<typeof responses>(404, { code: "NOT_FOUND" });

// @ts-expect-error a 200 body is not a 404's
reply<typeof responses>(404, { id: 1 });

// @ts-expect-error a 404 body is not a 200's
reply<typeof responses>(200, { code: "NOT_FOUND" });

// @ts-expect-error an undeclared status
reply<typeof responses>(418, { id: 1 });

// Naming the status as the second type argument still works.
reply<typeof responses, 404>(404, { code: "NOT_FOUND" });
// @ts-expect-error the named status picks the body
reply<typeof responses, 404>(404, { id: 1 });

export { responses };
