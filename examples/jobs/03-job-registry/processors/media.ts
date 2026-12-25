/**
 * A processor file for several job names: `defineProcessors` takes the
 * definitions and returns one `(job, ctx)` processor that dispatches on
 * `job.name`. A worker given this file runs all three names, wherever its
 * `target` puts each attempt.
 *
 * Run by `processor-file.ts`. Not meant to be run on its own.
 */
import { defineProcessors } from "@bunnery/jobs";
import { notify, resize, transcode } from "./media-jobs";

// `archive` is left out on purpose: the producer defines it, but this file,
// the one deployed, has no handler for it.
export default defineProcessors([resize, transcode, notify]);
