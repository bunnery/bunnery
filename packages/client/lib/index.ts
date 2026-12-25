/**
 * `@bunnery/client`: a typed HTTP client for the bunnery servers.
 *
 * Browser-safe: this entry imports nothing at run time but its checks
 * module, loaded with `import()` only when a call validates (that module
 * brings `@bunnery/contract`'s guards). `__tests__/bundleSafety.test.ts`
 * proves a browser bundle of it carries nothing of a server, and its entry
 * chunk nothing of @bunnery/contract.
 */
export { createClient } from "./client";
export {
  ClientError,
  HttpError,
  NetworkError,
  TimeoutError,
  UnexpectedStatusError,
  ValidationError,
} from "./errors";
export type { ValidationErrorIssue } from "./errors";
export type { Jsonify } from "./jsonify";
export type {
  AuthConfig,
  CallConfig,
  Client,
  ClientConfig,
  ClientFetchInit,
  ClientFlags,
  ClientMiddleware,
  ClientPeerCertificate,
  ClientTlsMaterial,
  ClientTlsOptions,
  FailureMode,
  PartValidation,
  RequestContext,
  Result,
  RetryConfig,
  RouteConfig,
  RouteEntry,
  RouteManifest,
  RouteMap,
  RouteSchemas,
  SchemaSource,
  ValidationConfig,
} from "./types";
