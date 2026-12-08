/**
 * The transport-agnostic contract core, published as the browser-safe
 * subpath `@bunnery/common/contract`. It lives in
 * `@bunnery/contract`:
 * this entry re-exports that package's root unchanged, after installing
 * @bunnery/common's logger resolution (`./logger`), so a guard's `logger` option
 * takes every logger @bunnery/common does.
 *
 * Browser-safe: @bunnery/contract imports no Bun or Node API, and @bunnery/common's
 * logger is dependency-free (`__tests__/contract/browserSafety.test.ts`
 * checks a browser bundle of this entry).
 */
import "./logger";

export * from "@bunnery/contract";
