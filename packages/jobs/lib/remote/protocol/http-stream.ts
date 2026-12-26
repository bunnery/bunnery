/**
 * The `http-stream` binding's wire rules, shared by the gateway that reads a
 * streamed invoke and the executor that writes one.
 *
 * A streamed invoke is the ordinary signed `POST` of an `invoke`, answered
 * with a stream of text frames (`./frame.ts`) instead of one `invoke-result`:
 *
 * - **SSE by default** (`text/event-stream`): each frame is one event,
 *   `id: <seq>`, `event: <op>`, `data: <the whole frame line>`. The stream
 *   opens with the comment `: open`, written at once, because `Bun.serve`
 *   sends no complete header block until the first body chunk and `fetch()`
 *   does not resolve until then.
 * - **NDJSON as the fallback** (`application/x-ndjson`): one frame per line.
 *   Some proxies buffer anything that is not `text/event-stream`, so NDJSON is
 *   only for an executor that cannot send SSE.
 *
 * Every frame is MAC'd with `sid` = the invoke's `id` and `dir` = `e`, and
 * sequenced from 1; the gateway verifies each before applying it. The stream
 * ends with `close` `COMPLETE` once every job has its `result`, `fail` or
 * `rejected`.
 *
 * **Re-attachment.** A stream cut mid-attempt is asked for again with
 * `GET <url>?stream=<invoke id>` and `Last-Event-ID: <last seq>`. The request
 * is signed in the envelope's body form over {@link reattachSignedBase}, so the
 * query and the header are under the MAC: a tampered `stream=` or
 * `Last-Event-ID` is refused as `SIGNATURE_INVALID`. The base starts with a
 * token no JSON envelope can begin with, so a signed re-attach is never
 * mistaken for a signed `POST`, nor the reverse.
 *
 * Internal; browser-safe.
 */

/** The content type of an SSE-framed stream. */
export const SSE_CONTENT_TYPE = "text/event-stream";

/** The content type of an NDJSON-framed stream. */
export const NDJSON_CONTENT_TYPE = "application/x-ndjson";

/** How a stream is framed on the wire. */
export type StreamFormat = "sse" | "ndjson";

/** The `accept` a gateway sends with an invoke it wants streamed. */
export const STREAM_ACCEPT = `${SSE_CONTENT_TYPE}, ${NDJSON_CONTENT_TYPE};q=0.5, application/json;q=0.1`;

/** The query parameter a re-attach `GET` names its stream with. */
export const REATTACH_QUERY = "stream";

/** The first line of a re-attach request's signed base. */
export const REATTACH_MAGIC = "BJ1-REATTACH";

/**
 * The headers an executor sends with a stream, for the proxies on the way:
 * `no-transform` and `x-accel-buffering: no` switch buffering off where a
 * proxy honours them.
 */
export const STREAM_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
});

/**
 * What a re-attach `GET` is signed over: the stream, the last event id
 * (`0` when the gateway has none) and the request's own `bun-jobs-id`, one
 * per line after {@link REATTACH_MAGIC}. Passed to the envelope's signer as
 * the body, since the request has none of its own.
 */
export function reattachSignedBase(
  stream: string,
  lastEventId: string,
  id: string,
): string {
  return `${REATTACH_MAGIC}\n${stream}\n${lastEventId === "" ? "0" : lastEventId}\n${id}`;
}

/** One media range of an `accept` header: its type and its weight. */
interface Range {
  /** `type/subtype`, lower-cased. */
  type: string;
  /** Its `q`, 0 to 1. */
  q: number;
}

/** The media ranges of an `accept` header, without parameters other than `q`. */
function rangesOf(accept: string): Range[] {
  const out: Range[] = [];
  for (const part of accept.split(",")) {
    const [type, ...params] = part.split(";");
    const name = type.trim().toLowerCase();
    if (name.length === 0) {
      continue;
    }
    let q = 1;
    for (const param of params) {
      const [key, value] = param.split("=");
      if (key.trim().toLowerCase() === "q") {
        const parsed = Number(value?.trim());
        q = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
      }
    }
    out.push({ type: name, q });
  }
  return out;
}

/**
 * Which stream an invoke's `accept` asks for: `sse` or `ndjson` when one of
 * them weighs more than `application/json` (and more than zero), else `null`
 * for the unary answer. A tie goes to SSE, then to the unary answer: a
 * client that names no stream gets what it always got. Wildcards never pick
 * a stream.
 */
export function negotiateStream(accept: string | null): StreamFormat | null {
  if (accept === null || accept.length === 0) {
    return null;
  }
  let sse = 0;
  let ndjson = 0;
  let json = 0;
  for (const range of rangesOf(accept)) {
    if (range.type === SSE_CONTENT_TYPE) {
      sse = Math.max(sse, range.q);
    } else if (range.type === NDJSON_CONTENT_TYPE) {
      ndjson = Math.max(ndjson, range.q);
    } else if (range.type === "application/json") {
      json = Math.max(json, range.q);
    }
  }
  if (sse > 0 && sse >= ndjson && sse > json) {
    return "sse";
  }
  if (ndjson > 0 && ndjson > json) {
    return "ndjson";
  }
  return null;
}

/** The stream format a response's `content-type` declares, or `null` for any other. */
export function streamFormatOf(
  contentType: string | null,
): StreamFormat | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return type === SSE_CONTENT_TYPE
    ? "sse"
    : type === NDJSON_CONTENT_TYPE
      ? "ndjson"
      : null;
}

/** One frame as it goes on the wire in `format`. */
export function streamChunk(
  format: StreamFormat,
  seq: number,
  op: string,
  line: string,
): string {
  return format === "sse"
    ? `id: ${seq}\nevent: ${op}\ndata: ${line}\n\n`
    : `${line}\n`;
}

/** What opens a stream in `format`: the SSE comment, or nothing for NDJSON. */
export function streamOpening(format: StreamFormat): string {
  return format === "sse" ? ": open\n\n" : "";
}
