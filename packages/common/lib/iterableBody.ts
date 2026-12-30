import { isNodeReadableStream } from "./utils/general";
import {
  isAnyArrayBuffer,
  isArrayBufferView,
  isFunction,
  isString,
} from "./utils/native";

/**
 * What {@link iterableBodyStream} turns into a stream.
 *
 * @typeParam T What the iterable yields.
 */
export type IterableBody<T> = AsyncIterable<T> | (() => AsyncIterable<T>);

const encoder = new TextEncoder();

/** `chunk` as bytes; what is neither text nor binary is left for Bun to refuse. */
function toBytes<T>(chunk: T): Uint8Array | T {
  if (isString(chunk)) {
    return encoder.encode(chunk);
  }
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  if (isArrayBufferView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  return isAnyArrayBuffer(chunk) ? new Uint8Array(chunk) : chunk;
}

/**
 * A stream of what `body` yields: an async iterable (a Node `Readable` is
 * one) or an `async function*`, given to `new Response()` in its place.
 *
 * It asks `body` for a chunk only when its reader wants one, and returns the
 * iterator when the reader leaves, which runs a generator's `finally`; a
 * `Readable` is destroyed, read or not. Given the iterable itself, Bun 1.4.2 does neither
 * while `response.body` is read from JavaScript (a socket-free `fetch()`,
 * compression): it takes chunk after chunk into memory until the source ends,
 * so an endless one takes all there is.
 *
 * As Bun does with the iterable, `null` and `undefined` are left out, and a
 * reader gets strings and binary chunks as `Uint8Array`s.
 */
export function iterableBodyStream<T>(
  body: IterableBody<T>,
): ReadableStream<Uint8Array | T> {
  // The bug in Bun: docs/bun-bugs/async-iterable-body-no-backpressure.md.
  let iterator: AsyncIterator<T> | undefined;
  /** Whether a chunk has been handed over. */
  let started = false;
  const open = (): AsyncIterator<T> =>
    (iterator ??= (isFunction(body) ? body() : body)[Symbol.asyncIterator]());
  return new ReadableStream<Uint8Array | T>(
    {
      async pull(controller) {
        let next: IteratorResult<T>;
        try {
          do {
            next = await open().next();
          } while (
            !next.done &&
            (next.value === undefined || next.value === null)
          );
        } catch (error) {
          if (started) {
            // Bun sends what it has read as a whole body when the stream fails
            // in the same turn: let the last chunk out, so the client sees the
            // body cut off (see `BunResponse#pullDestroyed`).
            await new Promise<void>((resolve) => setTimeout(resolve, 1));
          }
          throw error;
        }
        if (next.done) {
          controller.close();
        } else {
          started = true;
          controller.enqueue(toBytes(next.value));
        }
      },
      async cancel() {
        await open().return?.();
        if (isNodeReadableStream(body)) {
          // Its iterator does that only once a chunk has been asked for.
          body.destroy();
        }
      },
    },
    // Nothing is read ahead of the reader.
    { highWaterMark: 0 },
  );
}
