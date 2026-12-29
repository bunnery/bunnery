/**
 * The first-party summon providers for Google Cloud: `cloudRunJob`, a Cloud
 * Run job execution per summoned unit. Calls carry a token from
 * `@bunnery/jobs/provider/auth`, so no Google SDK is needed. Bun only.
 *
 * @module
 */
export { cloudRunJob, type CloudRunJobOptions } from "./google/cloud-run-job";
