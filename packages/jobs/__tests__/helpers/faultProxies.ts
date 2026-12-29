/**
 * The fault-injecting fakes moved into the shipped kit
 * (`lib/remote/testing/proxies.ts`); the tests keep importing them here.
 */
export type {
  BufferingHttpProxyOptions,
  HttpProxy,
  IdleCuttingProxy,
  IdleCuttingProxyOptions,
} from "../../lib/remote/testing/proxies";
export {
  bufferingHttpProxy,
  idleCuttingProxy,
  interceptingHttpProxy,
} from "../../lib/remote/testing/proxies";
