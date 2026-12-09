/**
 * `int32` is Bun's four-byte integer type for compiled builds, present in Bun
 * 1.4.6-canary.1. The `bun-types` this repository checks against predate it, so it
 * is declared here; remove this file once `bun-types` exports it, which a
 * duplicate-identifier error here will announce.
 */
declare module "bun" {
  /** A whole number in the 32-bit signed range; a `number` under the JIT. */
  export type int32 = number;
}
