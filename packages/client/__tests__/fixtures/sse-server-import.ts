/**
 * The `./sse` bundle-safety check's negative control: the event-stream
 * entry beside a value from @bunnery/common, which a browser bundle must never
 * carry. Built by `bundleSafety.test.ts`, never imported by a test.
 */
import { BunRouter } from "@bunnery/common";
import { sse } from "../../lib/sse";

export const router = new BunRouter();
export { sse };
