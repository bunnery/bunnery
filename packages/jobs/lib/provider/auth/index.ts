/**
 * `@bunnery/jobs/provider/auth`: the credentials a compute provider signs
 * its platform calls with, without an SDK or a dependency:
 *
 * - AWS: `signAwsRequest` (Signature Version 4 over a `Request`, on
 *   WebCrypto) and `resolveAwsCredentials` (the AWS SDKs' default chain, or a
 *   role to assume);
 * - Google Cloud: `resolveGoogleToken`, an access token from a
 *   service-account key or the metadata server;
 * - Azure: `resolveAzureToken`, a Resource Manager token from a client
 *   secret, a federated token or a managed identity.
 *
 * The first-party providers use exactly these, so a third-party provider for
 * another service of the same cloud needs nothing more.
 *
 * **Public at 0.x.** Like the rest of the provider API, these may still
 * change in a minor release; they are frozen when the provider core reaches
 * 1.0. Bun only.
 *
 * ```ts
 * import { resolveAwsCredentials, signAwsRequest } from "@bunnery/jobs/provider/auth";
 *
 * const request = await signAwsRequest(
 *   new Request("https://batch.eu-west-1.amazonaws.com/v1/submitjob", {
 *     method: "POST",
 *     headers: { "content-type": "application/json" },
 *     body: JSON.stringify(job),
 *   }),
 *   { credentials: await resolveAwsCredentials(), region: "eu-west-1", service: "batch" },
 * );
 * const response = await fetch(request);
 * ```
 *
 * @module
 */
export {
  type AwsCredentialSource,
  resolveAwsCredentials,
} from "./aws-credentials";
export {
  type AwsCredentials,
  signAwsRequest,
  type SignAwsRequestOptions,
} from "./sigv4";
export { type AzureTokenSource, resolveAzureToken } from "./azure-token";
export { type GoogleTokenSource, resolveGoogleToken } from "./google-token";
