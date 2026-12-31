import {
  defineRuntimeAdapter,
  RUNTIME_ADAPTER_API,
} from "@bunnery/jobs/remote";
import type { FnEvent, FnResult } from "./event";
import { fromResponse, toRequest } from "./event";

// One adapter for the platform, for every function on it.
export const createFnHandler = defineRuntimeAdapter<[event: FnEvent], FnResult>(
  {
    name: "my-functions-runtime",
    version: "1.0.0",
    apiVersion: RUNTIME_ADAPTER_API,
    // The platform's own limits: one call, one body.
    maxDurationMs: 60_000,
    maxBodyBytes: 262_144,
    // It sends the result once the function returns.
    streaming: false,
    toRequest,
    fromResponse,
  },
);
