/**
 * The `./react` bundle-safety check's negative control: the React entry
 * beside a value from @bunnery/common, which a browser bundle must never carry.
 * Built by `bundleSafety.test.ts`, never imported by a test.
 */
import { BunRouter } from "@bunnery/common";
import { createApiHooks } from "../../lib/react";

export const router = new BunRouter();
export { createApiHooks };
