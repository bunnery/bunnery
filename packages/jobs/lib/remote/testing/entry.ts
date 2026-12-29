// Becomes lib/remote/testing/index.ts, the "./remote/testing" entry, once its
// names are approved; until then no exports key names it.
/**
 * Tests for a remote executor, in any language: `conformRemoteExecutor`
 * drives one through the protocol from outside and reports which rules it
 * keeps, `assertConformance` fails a test on that report, the fault fakes
 * stand where a load balancer, a CDN or a broken network would, and
 * `spawnExecutor` runs an executor as a process a test can freeze. Bun only.
 */
export type { ConformanceCheck } from "../../provider/testing/report";
export { assertConformance } from "../../provider/testing/report";
export type { ConformanceFetch } from "./client";
export type { ConformRemoteExecutorOptions } from "./conform";
export { conformRemoteExecutor, DEFAULT_UNKNOWN_NAME } from "./conform";
export type {
  BufferingHttpProxyOptions,
  BufferingMode,
  Forward,
  HttpProxy,
  IdleCuttingProxy,
  IdleCuttingProxyOptions,
  Intercept,
  Upstream,
} from "./proxies";
export {
  bufferingHttpProxy,
  idleCuttingProxy,
  interceptingHttpProxy,
} from "./proxies";
export type { RemoteConformanceReport } from "./report";
export type {
  ExecutorLine,
  ExecutorStart,
  SpawnedExecutor,
  SpawnExecutorOptions,
} from "./spawn";
export { spawnExecutor } from "./spawn";
export type { ConformanceHandlers, ConformanceProcess } from "./run";
