/**
 * The first-party summon provider for Azure: `acaJob`, an Azure Container
 * Apps job execution per summoned unit, through Azure Resource Manager.
 * Calls carry a token from `@bunnery/jobs/provider/auth`, so no Azure SDK is
 * needed. Bun only.
 *
 * @module
 */
export { acaJob, type AcaJobOptions } from "./azure/aca-job";
