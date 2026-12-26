/**
 * The AWS compute providers, on the public plugin API alone, like any
 * third-party provider: `ecsRunTask`, an ECS task per summoned unit. Calls
 * are signed with `@bunnery/jobs/provider/auth`, so no AWS SDK is needed.
 * Bun only.
 *
 * @module
 */
export { ecsRunTask, type EcsRunTaskOptions } from "./aws/ecs";
