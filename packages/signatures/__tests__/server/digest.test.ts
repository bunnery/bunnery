/** `verifyContentDigest()`: RFC 9530's examples, and what it refuses. */
import { describe, expect, it } from "bun:test";
import { contentDigest } from "../../lib";
import { verifyContentDigest } from "../../lib/server";

const BODY = new TextEncoder().encode('{"hello": "world"}\n');
const SHA256 = "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:";
const SHA512 =
  "sha-512=:YMAam51Jz/jOATT6/zvHrLVgOYTGFy1d6GJiOHTohq4yP+pgk4vf2aCsyRZOtw8MjkM7iw7yZ/WkppmM44T3qg==:";

describe("verifyContentDigest", () => {
  it("accepts RFC 9530's sha-256 and sha-512 examples, alone or together", () => {
    expect(verifyContentDigest(SHA256, BODY)).toBe(true);
    expect(verifyContentDigest(SHA512, BODY)).toBe(true);
    expect(verifyContentDigest(`${SHA256}, ${SHA512}`, BODY)).toBe(true);
  });

  it("agrees with contentDigest()", async () => {
    const body = crypto.getRandomValues(new Uint8Array(5000));
    expect(
      verifyContentDigest(await contentDigest(body, "sha-512"), body),
    ).toBe(true);
  });

  it("refuses another body, a missing field, an unknown algorithm alone, a bad member, and one wrong of two", () => {
    expect(
      verifyContentDigest(
        SHA256,
        new TextEncoder().encode('{"hello": "world"}'),
      ),
    ).toBe(false);
    expect(verifyContentDigest(null, BODY)).toBe(false);
    expect(verifyContentDigest("md5=:AAAA:", BODY)).toBe(false);
    expect(verifyContentDigest(`md5=:AAAA:, ${SHA256}`, BODY)).toBe(true);
    expect(verifyContentDigest('sha-256="text"', BODY)).toBe(false);
    expect(verifyContentDigest("sha-256=:AAAA:", BODY)).toBe(false);
    expect(
      verifyContentDigest(`${SHA256}, sha-512=:${"A".repeat(86)}==:`, BODY),
    ).toBe(false);
    expect(verifyContentDigest("sha-256", BODY)).toBe(false);
    expect(verifyContentDigest(`${SHA256},${" ".repeat(4096)}`, BODY)).toBe(
      false,
    );
  });
});
