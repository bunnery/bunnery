/**
 * Reading a stored response frame back (`lib/http/frame.ts`): a frame whose
 * JSON part is not the shape its kind needs decodes as `undefined`, a miss,
 * never as a response built from it. Each malformed frame has the
 * well-formed one beside it as the control.
 */
import { describe, expect, it } from "bun:test";
import type { StoredResponseMeta } from "../../lib/http/frame";
import {
  decodeFrame,
  encodeResponse,
  encodeUncacheable,
  encodeVary,
  readHeaderLines,
} from "../../lib/http/frame";

const META: StoredResponseMeta = {
  status: 200,
  statusText: "OK",
  headers: [["content-type", "text/plain"]],
  storedAt: 1,
  age: 0,
  freshUntil: null,
  staleWhileRevalidate: 0,
  staleIfError: 0,
  tags: ["t"],
};
const BODY = new Uint8Array([1, 2, 3]);

/** A response frame whose meta is `meta`, as JSON, framed as encodeResponse does. */
function frameWithMeta(meta: object): Uint8Array {
  const good = encodeResponse({ meta: META, body: BODY });
  const json = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(8 + json.byteLength + BODY.byteLength);
  out.set(good.subarray(0, 4));
  new DataView(out.buffer).setUint32(4, json.byteLength, true);
  out.set(json, 8);
  out.set(BODY, 8 + json.byteLength);
  return out;
}

describe("decodeFrame", () => {
  it("decodes each kind it encoded", () => {
    expect(decodeFrame(encodeResponse({ meta: META, body: BODY }))).toEqual({
      kind: "response",
      response: { meta: META, body: BODY },
    });
    expect(decodeFrame(encodeUncacheable())).toEqual({ kind: "uncacheable" });
    const vary = decodeFrame(
      encodeVary({
        vary: ["accept"],
        values: ["text/html"],
        response: { meta: META, body: BODY },
      }),
    );
    expect(vary?.kind).toBe("vary");
  });
  it("the control: a frame rebuilt from a good meta decodes", () => {
    expect(decodeFrame(frameWithMeta(META))?.kind).toBe("response");
  });
  it("is a miss for a meta of the wrong shape", () => {
    for (const meta of [
      { ...META, status: "200" },
      { ...META, headers: [["a"]] },
      { ...META, headers: [["a", 1]] },
      { ...META, freshUntil: "never" },
      { ...META, tags: ["t", 2] },
      { statusText: "OK" },
    ]) {
      expect(decodeFrame(frameWithMeta(meta)), JSON.stringify(meta)).toBe(
        undefined,
      );
    }
  });
  it("is a miss for what is not a frame", () => {
    expect(decodeFrame("text")).toBeUndefined();
    expect(decodeFrame(new Uint8Array([1, 2]))).toBeUndefined();
    const bad = encodeResponse({ meta: META, body: BODY });
    bad[8] = 0x7b + 1; // the JSON's opening brace, broken
    expect(decodeFrame(bad)).toBeUndefined();
  });
});

describe("readHeaderLines", () => {
  it("reads [name, value] pairs", () => {
    expect(readHeaderLines([["a", "1"]])).toEqual([["a", "1"]]);
  });
  it("refuses anything else", () => {
    for (const value of [[["a"]], [["a", "1", "2"]], [[1, "1"]], "a", null]) {
      expect(readHeaderLines(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});
