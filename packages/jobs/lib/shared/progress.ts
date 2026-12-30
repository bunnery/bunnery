import type { JsonObject } from "@bunnery/common/contract";

/**
 * What a unit of work reports as its progress: a percentage, or a record of
 * whatever the work wants to say.
 *
 * A runner's `ctx.progress()` takes it today, and so does a job's
 * `updateProgress()`. It lives in `shared` so both can name one type. The
 * record is stored and sent as JSON, so its values are JSON values.
 */
export type RunProgress = number | JsonObject;
