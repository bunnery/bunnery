/**
 * The English as a stream: an async iterable of entries, or a byte stream of
 * NDJSON, one `{ "key": …, "message": …, "note"?: … }` a line. NDJSON reads
 * one line at a time, from a file (`Bun.file("en.ndjson").stream()`), an
 * HTTP body or the command line's output, so a large catalogue is never
 * held whole. Browser-safe; nothing runs at load.
 */
import type { EnglishEntry } from "./core/define";
import { isRecord } from "./core/check";

/**
 * A stream of English: entries (`{ key, message, note? }`) as an async
 * iterable, or the bytes of NDJSON, one entry a line.
 */
export type EnglishStream =
  | AsyncIterable<EnglishEntry>
  | Iterable<EnglishEntry>
  | ReadableStream<Uint8Array>;

/** The longest NDJSON line read, in characters: past it the stream is refused, so one bad line cannot fill memory. */
const MAX_LINE = 1_000_000;

/** Who the errors are from. */
const FN = "translate";

/** The entry a line or an item holds, or a `TypeError` saying where it went wrong. */
function readEntry(value: unknown, where: string): EnglishEntry {
  if (
    !isRecord(value) ||
    !("key" in value) ||
    typeof value.key !== "string" ||
    value.key === "" ||
    !("message" in value) ||
    typeof value.message !== "string"
  ) {
    throw new TypeError(
      `${FN}: ${where} of the English is not an entry like {"key": "checkout.items", "message": "…"}`,
    );
  }
  const note = "note" in value ? value.note : undefined;
  if (note !== undefined && typeof note !== "string") {
    throw new TypeError(
      `${FN}: ${where} of the English is not an entry like {"key": "checkout.items", "message": "…"}`,
    );
  }
  return note === undefined
    ? { key: value.key, message: value.message }
    : { key: value.key, message: value.message, note };
}

/** Reads the lines of NDJSON bytes, one entry each; blank lines are skipped. */
async function* readNdjson(
  bytes: ReadableStream<Uint8Array>,
): AsyncGenerator<EnglishEntry> {
  const reader = bytes.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let line = 0;
  const parse = (text: string): EnglishEntry | undefined => {
    line++;
    const trimmed = text.endsWith("\r") ? text.slice(0, -1) : text;
    if (trimmed.trim() === "") return undefined;
    try {
      return readEntry(JSON.parse(trimmed), `line ${line}`);
    } catch (error) {
      // `JSON.parse` throws a `SyntaxError`; the entry's check a `TypeError`.
      if (error instanceof SyntaxError) {
        throw new TypeError(`${FN}: line ${line} of the English is not JSON`, {
          cause: error,
        });
      }
      throw error;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      let start = 0;
      for (
        let end = pending.indexOf("\n");
        end !== -1;
        end = pending.indexOf("\n", start)
      ) {
        const entry = parse(pending.slice(start, end));
        start = end + 1;
        if (entry !== undefined) yield entry;
      }
      pending = pending.slice(start);
      if (pending.length > MAX_LINE) {
        throw new TypeError(
          `${FN}: line ${line + 1} of the English is longer than ${MAX_LINE} characters`,
        );
      }
      if (done) break;
    }
    const last = parse(pending);
    if (last !== undefined) yield last;
  } finally {
    reader.releaseLock();
    // Stops a file or body still being read when the reading ends early.
    void bytes.cancel().catch(() => {});
  }
}

/** The entries of `stream`, one at a time, checked. */
export async function* readEnglish(
  stream: EnglishStream,
): AsyncGenerator<EnglishEntry> {
  if (stream instanceof ReadableStream) {
    yield* readNdjson(stream);
    return;
  }
  let index = 0;
  // Each item is checked: a stream typed as entries may hold anything.
  for await (const value of stream) {
    yield readEntry(value, `entry ${++index}`);
  }
}
