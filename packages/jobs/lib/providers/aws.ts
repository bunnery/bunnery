/**
 * The AWS compute providers, on the public plugin API alone, like any
 * third-party provider: `ecsRunTask`, an ECS task per summoned unit, and
 * `lambdaInvoke`, an asynchronous Lambda invocation per unit. Calls are
 * signed with `@bunnery/jobs/provider/auth`, so no AWS SDK is needed. Bun
 * only.
 *
 * @module
 */
export { ecsRunTask, type EcsRunTaskOptions } from "./aws/ecs";
export { lambdaExecute, type LambdaExecuteOptions } from "./aws/lambda-execute";
export {
  lambdaInvoke,
  type LambdaInvokeOptions,
  SUMMON_PAYLOAD_KEY,
} from "./aws/lambda";
