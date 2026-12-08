/**
 * The root's re-exports of @bunnery/common's request, response and upload types
 * (#1016) are type-only: the root module exports no value under any of those
 * names, so nothing changes at run time or in a bundle. The type half is
 * `rootTypeReexports.type-test.ts`.
 */
import { describe, expect, it } from "bun:test";
import * as root from "../lib/index";

/** The names the root re-exports from @bunnery/common as types only. */
const TYPE_ONLY = [
  "BunRequest",
  "BunResponse",
  "DiskStorageFile",
  "MemoryStorageFile",
  "StorageFile",
  "UploadFilterHandler",
  "UploadOptions",
] as const;

describe("bun-nest's root: bun-common's types, type-only (#1016)", () => {
  for (const name of TYPE_ONLY) {
    it(`${name} is no value at run time`, () => {
      expect(Object.keys(root)).not.toContain(name);
    });
  }
});
