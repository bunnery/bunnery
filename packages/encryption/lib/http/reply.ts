/** Encrypts what a route answers, as it is produced. */
import type {
  BunResponseTransform,
  BunResponseTransformBody,
} from "@bunnery/common";
import type { OpenedMessage } from "../server/decryptor";
import type { ReplySealer } from "../server/reply";
import { concat, toBase64Url, utf8 } from "../bytes";
import {
  BODILESS,
  joinContent,
  MEDIA_TYPE,
  MESSAGE_HEADER,
  RECORD_BYTES,
  splitRecords,
} from "../format";
import { replySealer } from "../server/reply";
import { isRefusal } from "./refusal";

/**
 * The headers that describe the plain body. A hash of it would tell when two
 * replies are equal, and its exact length what a short one says.
 */
const BODY_HEADERS = [
  "ETag",
  "Content-Length",
  "Content-Digest",
  "Repr-Digest",
  "Digest",
  "Content-MD5",
] as const;

/**
 * A body whose bytes are at hand, or `undefined` for one that has to be read.
 * A stream's chunk is whatever its writer gave, so anything.
 */
function readBytes(body: unknown): Uint8Array | undefined {
  if (typeof body === "string") return utf8(body);
  if (ArrayBuffer.isView(body))
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer || body instanceof SharedArrayBuffer)
    return new Uint8Array(body);
  return undefined;
}

/** A whole reply at once: full records, and a last one with the rest. */
function sealWhole(
  { prefix, seal }: ReplySealer,
  content: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  const records = splitRecords(content);
  return concat(
    prefix,
    ...records.map((record, index) =>
      seal(record, index === records.length - 1),
    ),
  );
}

/**
 * A reply that is still being written: its head at once, then each chunk as
 * it comes, in records of its own, and an empty last record at the end. One
 * that fails on the way has no last record, so it cannot pass for a whole one.
 * Neither can one with a chunk that is not text or bytes: it fails there.
 */
function sealStream<T>(
  { prefix, seal }: ReplySealer,
  head: Uint8Array<ArrayBuffer>,
  body: ReadableStream<T>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(concat(prefix, seal(head, false)));
    },
    async pull(controller) {
      try {
        let bytes: Uint8Array | undefined;
        // An empty chunk would be an empty record, which only the last may be.
        do {
          const { done, value } = await reader.read();
          if (done) {
            controller.enqueue(seal(new Uint8Array(0), true));
            controller.close();
            return;
          }
          bytes = readBytes(value);
          if (bytes === undefined)
            throw new TypeError(
              "A chunk of an encrypted reply must be text or bytes",
            );
        } while (bytes.length === 0);
        for (let at = 0; at < bytes.length; at += RECORD_BYTES)
          controller.enqueue(
            seal(bytes.subarray(at, at + RECORD_BYTES), false),
          );
      } catch (error) {
        // What writes it has to stop: nobody reads on.
        reader.cancel(error).catch(() => {});
        throw error;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

/**
 * Tells what writes `response` that nobody will read it, so that it stops and
 * lets go of what it holds. A moment later, when the reply in its place has
 * been handed on: a `res.write()` stream ends the response as it is cancelled.
 */
function unread(
  response: Response,
  body: BunResponseTransformBody | undefined,
): void {
  // A body that is at hand holds nothing.
  if (body === undefined)
    queueMicrotask(() => void response.body?.cancel().catch(() => {}));
}

/**
 * The transform that encrypts every reply to the request `opened` came from.
 * The status and the headers stay as they are, but for the ones that describe
 * the plain body; the body's type, and the name of a file in
 * `Content-Disposition`, are sealed with it. A reply without a body
 * has its sealed head in a header, so that its status can be checked as well.
 * A refusal by an `encryptedRoute()` further down goes out as it is.
 */
export function sealingTransform(
  opened: Omit<OpenedMessage, "content">,
): BunResponseTransform {
  return {
    transform(response, { res, body }) {
      if (isRefusal(body)) return response;
      const { status, statusText } = response;
      const headers = new Headers(response.headers);
      const type = headers.get("Content-Type");
      const disposition = headers.get("Content-Disposition");
      headers.delete("Content-Disposition");
      for (const name of BODY_HEADERS) headers.delete(name);
      // `no-transform`: ciphertext does not compress.
      headers.set("Cache-Control", "no-store, no-transform");
      // A connection that changes its protocol is not a reply.
      if (status === 101) {
        unread(response, body);
        return new Response(null, { status, statusText, headers });
      }
      const bodiless = BODILESS.includes(status);
      // The stream is cancelled for a transform that throws.
      if (!bodiless && headers.has("Content-Encoding"))
        throw new Error(
          "An encrypted reply cannot have a Content-Encoding: leave the body uncompressed",
        );
      headers.set("Content-Type", MEDIA_TYPE);
      const head = {
        s: status,
        ...(type === null ? {} : { t: type }),
        ...(disposition === null ? {} : { d: disposition }),
      };
      const sealer = replySealer(opened);
      if (bodiless || res.req.method === "HEAD") {
        const sealed = sealWhole(sealer, joinContent(head, new Uint8Array(0)));
        headers.set(MESSAGE_HEADER, toBase64Url(sealed));
        // A page on another origin sees no header that is not named here. It
        // is named always: a proxy may be what allows the other origin.
        headers.append("Access-Control-Expose-Headers", MESSAGE_HEADER);
        unread(response, body);
        return new Response(null, { status, statusText, headers });
      }
      const bytes = readBytes(body);
      const stream = bytes === undefined ? response.body : null;
      return new Response(
        stream === null
          ? sealWhole(sealer, joinContent(head, bytes ?? new Uint8Array(0)))
          : sealStream(sealer, joinContent(head, new Uint8Array(0)), stream),
        { status, statusText, headers },
      );
    },
  };
}
