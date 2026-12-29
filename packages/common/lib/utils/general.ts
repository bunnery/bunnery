import type { Constructor } from "../types/general";
import { Buffer } from "node:buffer";
import { extname } from "node:path";
import type { Readable } from "node:stream";
import { loadCrypto, loadFsPromises, loadStream } from "./lazyDeps";
import { mimeExtensionOf, mimeTypeOf } from "./mimeTable";

/**
 * Set on a native `Request` that is answered without a socket — by a
 * `fetch()`: `true` (see `markSocketFree`), or the `SocketFreeExchange`
 * answering it. Read by the response (Bun's implicit text type, and whether
 * its body streams) and by the request (a body read without its bytes needs
 * a served request's framing to trust `Content-Length`).
 */
export const SOCKET_FREE: unique symbol = Symbol(
  "bun-common socket-free request",
);

export function streamToBuffer(stream: Readable): Promise<Buffer> {
  if (loadStream().isReadable(stream)) {
    return new Promise((resolve, reject) => {
      const buffs: Uint8Array[] = [];
      stream.on("data", function (d: Uint8Array) {
        buffs.push(d);
      });

      stream.on("end", function () {
        resolve(Buffer.concat(buffs));
      });

      stream.on("error", function (e) {
        reject(e);
      });
    });
  }

  throw new Error("Stream is not readable");
}

/**
 * `node:crypto`'s `randomBytes`, promisified: `size` random bytes. Loads
 * `node:crypto` on its first call.
 */
export const randomBytes = (size: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    loadCrypto().randomBytes(size, (error, bytes) => {
      if (error) {
        reject(error);
      } else {
        resolve(bytes);
      }
    });
  });

export const pathExists = async (path: string) => {
  try {
    await loadFsPromises().stat(path);
  } catch {
    return false;
  }

  return true;
};

export const getUniqueFilename = async (filename: string) => {
  const buffer = await randomBytes(16);
  const ext = extname(filename);
  return buffer.toString("hex") + ext;
};

/** Whether `str` is a media type mime knows an extension for (`text/html`). */
export const isMime = (str: string) => {
  return !!mimeExtensionOf(str);
};

/** `str` itself when it is a known media type, else the type of `str` as an extension or file name (`json`), else `null`. */
export const getMimeFromStr = (str: string) => {
  return isMime(str) ? str : mimeTypeOf(str);
};

export function applyMixins<T extends Constructor>(
  derivedCtor: T,
  baseCtors: Constructor[],
): void {
  baseCtors.forEach((baseCtor) => {
    Object.getOwnPropertyNames(baseCtor.prototype).forEach((name) => {
      // An own property name always has a descriptor.
      const descriptor = Object.getOwnPropertyDescriptor(
        baseCtor.prototype,
        name,
      );
      if (descriptor) {
        Object.defineProperty(derivedCtor.prototype, name, descriptor);
      }
    });
  });
}

/**
 * True for a Node `Readable`, or anything shaped like one (`pipe` and `read`
 * methods). Takes `unknown`: inspecting an arbitrary value is its purpose.
 * Every `Readable` has both on its prototype, so the shape alone decides, and
 * the check needs no `node:stream` loaded.
 */
export function isNodeReadableStream(value: unknown): value is Readable {
  return (
    value !== null &&
    typeof value === "object" &&
    "pipe" in value &&
    typeof value.pipe === "function" &&
    "read" in value &&
    typeof value.read === "function"
  );
}
