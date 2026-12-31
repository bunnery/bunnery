/**
 * `readError`, the one way this package turns a thrown value into an
 * `Error`: an `Error` as it is, anything else wrapped with it as the cause.
 * Taken from @bunnery/contract, which has no side effects, so the
 * `./encryption` entry stays as small as its own code.
 */
export { readError } from "@bunnery/contract";
