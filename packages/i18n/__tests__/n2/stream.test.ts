/**
 * Reading the English stream: NDJSON split anywhere (inside a line, inside
 * a multi-byte character), CRLF and blank lines, a last line without a
 * newline, iterables of entries, and the refusals that name the line.
 */
import { describe, expect, it } from "bun:test";
import { readEnglish } from "../../lib/stream";

/** A byte stream of `text` cut into chunks of `size` bytes. */
function chunked(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

const read = (stream: Parameters<typeof readEnglish>[0]) =>
  Array.fromAsync(readEnglish(stream));

describe("readEnglish", () => {
  const text =
    '{"key":"a.one","message":"Café {name}","note":"a greeting"}\r\n\n{"key":"a.two","message":"Zwei 🙂"}';

  for (const size of [1, 2, 3, 7, 1024]) {
    it(`reads NDJSON cut every ${size} bytes`, async () => {
      expect(await read(chunked(text, size))).toEqual([
        { key: "a.one", message: "Café {name}", note: "a greeting" },
        { key: "a.two", message: "Zwei 🙂" },
      ]);
    });
  }

  it("reads an array or an async iterable of entries", async () => {
    const entries = [{ key: "a.one", message: "One" }];
    expect(await read(entries)).toEqual(entries);
    async function* gen() {
      yield* entries;
    }
    expect(await read(gen())).toEqual(entries);
  });

  it("refuses a line that is not JSON, or not an entry, naming it", async () => {
    await expect(
      read(chunked('{"key":"a.b","message":"x"}\n{oops\n', 4)),
    ).rejects.toThrow("translate: line 2 of the English is not JSON");
    await expect(read(chunked('\n{"key":"a.b"}\n', 4))).rejects.toThrow(
      'translate: line 2 of the English is not an entry like {"key": "checkout.items", "message": "…"}',
    );
    await expect(read([{ key: "a.b", message: 1 }] as never)).rejects.toThrow(
      "translate: entry 1 of the English is not an entry",
    );
  });

  it("refuses a line longer than a million characters", async () => {
    await expect(read(chunked("x".repeat(1_000_001), 65_536))).rejects.toThrow(
      "translate: line 1 of the English is longer than 1000000 characters",
    );
  });

  it("negative control: a line of exactly a million characters is read to its end", async () => {
    await expect(read(chunked("x".repeat(1_000_000), 65_536))).rejects.toThrow(
      "translate: line 1 of the English is not JSON",
    );
  });
});
