/**
 * The first-party summon providers for Google Cloud: `cloudRunJob`, a Cloud
 * Run job execution per summoned unit, and `cloudRunWorkerPool`, a worker
 * pool whose instance count each summon raises. Calls carry a token from
 * `@bunnery/jobs/provider/auth`, so no Google SDK is needed. Bun only.
 *
 * @module
 */
export { cloudRunJob, type CloudRunJobOptions } from "./google/cloud-run-job";
export {
  cloudRunWorkerPool,
  type CloudRunWorkerPoolOptions,
} from "./google/cloud-run-pool";
