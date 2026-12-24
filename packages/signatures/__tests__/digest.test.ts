/** RFC 9530 Content-Digest against the published values, with controls. */
import { brotliCompressSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { contentDigest } from "../lib";

const JSON_BODY = '{"hello": "world"}';

describe("contentDigest", () => {
  it("reproduces RFC 9530 B.1 (sha-256 of the JSON and its line feed)", async () => {
    expect(await contentDigest(`${JSON_BODY}\n`)).toBe(
      "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:",
    );
  });

  it("control: without the line feed it differs", async () => {
    expect(await contentDigest(JSON_BODY)).not.toBe(
      "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:",
    );
  });

  it("reproduces RFC 9421 B.2's test-request digest (sha-512)", async () => {
    expect(await contentDigest(JSON_BODY, "sha-512")).toBe(
      "sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:",
    );
  });

  it("reproduces RFC 9530 B.4 over the content as coded (real brotli, not the RFC's printed hex)", async () => {
    const coded = brotliCompressSync(`${JSON_BODY}\n`);
    expect(await contentDigest(new Uint8Array(coded))).toBe(
      "sha-256=:d435Qo+nKZ+gLcUHn7GQtQ72hiBVAgqoLsZnZPiTGPk=:",
    );
  });

  it("takes bytes, an ArrayBuffer and a string alike", async () => {
    const bytes = new TextEncoder().encode(JSON_BODY);
    const want = await contentDigest(JSON_BODY);
    expect(await contentDigest(bytes)).toBe(want);
    expect(await contentDigest(bytes.buffer as ArrayBuffer)).toBe(want);
  });

  it("refuses a deprecated or unknown algorithm", async () => {
    await expect(contentDigest(JSON_BODY, "md5" as "sha-256")).rejects.toThrow(
      'the digest algorithm must be "sha-256" or "sha-512", not "md5"',
    );
    await expect(contentDigest(42 as unknown as string)).rejects.toThrow(
      "the body must be a Uint8Array, an ArrayBuffer or a string",
    );
  });
});
