/**
 * Compile-time checks for the root's type-only re-exports of bun-common's
 * request, response and upload types (#1016): each is bun-common's own type,
 * not a copy, so an app can type a controller from `@kingsleyweb/bun-nest`
 * alone. Checked by `bun run check` (`bun test` never reads a
 * `*.type-test.ts`). The runtime half, that the root exports no value under
 * these names, is `rootTypeReexports.test.ts`. Negative control: remove a
 * name from the root's `export type { … }` and this file fails with TS2305.
 */
import type * as common from "@kingsleyweb/bun-common";
import type {
  BunRequest,
  BunResponse,
  DiskStorageFile,
  MemoryStorageFile,
  StorageFile,
  UploadFilterHandler,
  UploadOptions,
} from "../lib/index";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
/** Compiles only for `true`. */
type Expect<T extends true> = T;
/** `true` when `T` is `any`. */
type IsAny<T> = 0 extends 1 & T ? true : false;

export type _request = Expect<Equal<BunRequest, common.BunRequest>>;
export type _response = Expect<Equal<BunResponse, common.BunResponse>>;
export type _diskFile = Expect<Equal<DiskStorageFile, common.DiskStorageFile>>;
export type _memoryFile = Expect<
  Equal<MemoryStorageFile, common.MemoryStorageFile>
>;
export type _storageFile = Expect<Equal<StorageFile, common.StorageFile>>;
export type _filter = Expect<
  Equal<UploadFilterHandler, common.UploadFilterHandler>
>;
export type _options = Expect<Equal<UploadOptions, common.UploadOptions>>;
export type _notAny = Expect<
  Equal<
    [
      IsAny<BunRequest>,
      IsAny<BunResponse>,
      IsAny<StorageFile>,
      IsAny<UploadOptions>,
    ],
    [false, false, false, false]
  >
>;

/** The way a controller uses them: `@Req()`, `@UploadedFile()`. */
export function describeUpload(
  req: BunRequest,
  file: MemoryStorageFile,
): string {
  return `${req.ip ?? ""} ${file.originalFilename} ${file.buffer.length}`;
}
