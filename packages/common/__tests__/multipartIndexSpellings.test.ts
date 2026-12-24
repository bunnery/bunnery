/**
 * `limits.fieldArrayIndexLimit` against every spelling of an array index the
 * default field inflator (the query-string parser) reads, not only `a[5]`:
 * percent-encoded digits, an index after a closing bracket, and one closed by
 * a bracket after a dot. Each is refused as `a[5]` is, in both the buffered
 * and the event-driven parse.
 */
import type { MultiPartOptions } from "../lib";
import { describe, expect, it } from "bun:test";
import { UploadError } from "../lib";
import { makeRequest } from "./helpers";

type Part =
  [name: string, value: string] | [name: string, file: Blob, filename: string];

/** What `getMultiParts(options)` settles to: the fields, or the refusal's code. */
async function parse(
  parts: Part[],
  options: MultiPartOptions = {},
): Promise<{ fields: Record<string, unknown> } | { code: string }> {
  const fd = new FormData();
  for (const part of parts) {
    if (part.length === 3) {
      fd.append(part[0], part[1], part[2]);
    } else {
      fd.append(part[0], part[1]);
    }
  }
  const req = await makeRequest({ method: "POST", body: fd });
  try {
    return { fields: (await req.getMultiParts(options)).fields };
  } catch (error) {
    expect(error).toBeInstanceOf(UploadError);
    return { code: (error as UploadError).code };
  }
}

/** Forces the event-driven parse: a file to sniff. */
const sniffed: Part = ["zz", new Blob(["x"]), "z.txt"];

/** Spellings of index 99999999 the inflator reads, with `a[…]` the plain one. */
const SPELLINGS = [
  "a[%39%39%39%39%39%39%39%39]",
  "a[b]99999999",
  "a.99999999]",
  "a[99999999",
  "x=1&a[99999999]",
];

describe("multipart: every spelling of a large index is refused", () => {
  for (const name of SPELLINGS) {
    it(name, async () => {
      for (const extra of [[], [sniffed]] as Part[][]) {
        expect(await parse([[name, "x"], ...extra])).toEqual({
          code: "LIMIT_FIELD_ARRAY_INDEX",
        });
      }
    });
  }

  it("at the limit and one above it, encoded", async () => {
    const limits = { limits: { fieldArrayIndexLimit: 10 } };
    const at = await parse([["a[%31%30]", "x"]], limits);
    expect("fields" in at && (at.fields.a as unknown[]).length).toBe(11);
    expect(await parse([["a[%31%31]", "x"]], limits)).toEqual({
      code: "LIMIT_FIELD_ARRAY_INDEX",
    });
  });

  it("negative control: an index the parser keeps as an object key passes", async () => {
    // A part ending at `.` or `[`, or after a `.`, is an object key.
    for (const name of ["a.99999999", "a.99999999.b", "a.99999999[b]"]) {
      const result = await parse([[name, "x"]]);
      expect("fields" in result, name).toBe(true);
      expect(
        Array.isArray((result as { fields: { a: unknown } }).fields.a),
      ).toBe(false);
    }
  });

  it("negative control: a custom inflator reads names as multer does", async () => {
    const result = await parse([["a[b]99999999", "x"]], {
      fieldInflator: async (name, value) => ({ [name]: value }),
    });
    expect(result).toEqual({ fields: { "a[b]99999999": "x" } });
  });
});
