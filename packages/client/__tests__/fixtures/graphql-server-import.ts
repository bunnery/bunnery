/**
 * The `./graphql` bundle-safety check's negative control: the GraphQL
 * entry beside a value from @bunnery/common, which a browser bundle must never
 * carry. Built by `bundleSafety.test.ts`, never imported by a test.
 */
import { BunRouter } from "@bunnery/common";
import { createGraphQLClient } from "../../lib/graphql";

export const router = new BunRouter();
export { createGraphQLClient };
