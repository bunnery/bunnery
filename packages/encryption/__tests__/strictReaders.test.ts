/**
 * The checks that took the place of type assertions: what each one lets
 * through and what it refuses, so a reader put back as a cast fails here.
 */
import { describe, expect, it } from "bun:test";
import { encryptedFetch } from "../lib";
import { DecryptionError } from "../lib/errors";
import { encryptRoutes } from "../lib/client";
import { readContent } from "../lib/format";
import { utf8 } from "../lib/bytes";

/** Content whose head is `text`, as it would be sealed. */
function contentOf(text: string): Uint8Array<ArrayBuffer> {
  const head = utf8(text);
  const content = new Uint8Array(2 + head.length + 1);
  content[0] = head.length >> 8;
  content[1] = head.length & 255;
  content.set(head, 2);
  content[content.length - 1] = 7;
  return content;
}

describe("readContent()", () => {
  it("reads a head that is an object, and the bytes after it", () => {
    const { head, body } = readContent(contentOf('{"purpose":"card"}'));
    expect(head).toEqual({ purpose: "card" });
    expect([...body]).toEqual([7]);
  });

  it("refuses a head that is a list, null, a number or text", () => {
    for (const text of ["[1,2]", "[]", "null", "42", '"card"'])
      expect(() => readContent(contentOf(text)), text).toThrow(
        new DecryptionError("MALFORMED"),
      );
  });
});

describe("what an encryptor is", () => {
  it("is refused by encryptedFetch() and encryptRoutes() when it is not one", () => {
    // From JavaScript: none of these is what createEncryptor() returns.
    for (const given of [null, undefined, "key", 42, {}, { "~fetch": 1 }]) {
      expect(() =>
        // @ts-expect-error -- not an encryptor, as JavaScript may pass
        encryptedFetch(given),
      ).toThrow("encryptedFetch() takes what createEncryptor() returns");
      expect(() =>
        // @ts-expect-error -- not an encryptor, as JavaScript may pass
        encryptRoutes(given, { routes: ["POST /payments"] }),
      ).toThrow("encryptRoutes() takes what createEncryptor() returns");
    }
  });
});
