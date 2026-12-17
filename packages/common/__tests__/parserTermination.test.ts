/**
 * The parsers that read what a client sends end on every input, cut short
 * anywhere. An XML body ending inside a start tag (`<a`) used to loop for
 * good, and with it the whole server.
 *
 * Each case runs in a child process killed after {@link LIMIT_MS}: a parser
 * that never returns blocks its own thread, so no timer in this process could
 * fail the test.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import process from "node:process";
import { parseXmlToObject } from "../lib/utils/native";

/** How long a child may take; each needs well under a second. */
const LIMIT_MS = 20_000;

/** The parser's two refusals. */
const NO_ELEMENT = "No XML element found";
const CUT_SHORT = "Unexpected end of XML inside a start tag";

/** Runs a case of the child and returns what it reported. */
async function run(name: string): Promise<unknown> {
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "parserTerminationChild.ts"),
      name,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
      timeout: LIMIT_MS,
      killSignal: "SIGKILL",
    },
  );
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (child.signalCode !== null) {
    throw new Error(`"${name}" was still parsing after ${LIMIT_MS} ms`);
  }
  expect(err).toBe("");
  return JSON.parse(out);
}

describe("a parser given text cut short anywhere", () => {
  it(
    "ends on every prefix and suffix of an XML document",
    async () => {
      expect(await run("xml")).toEqual([NO_ELEMENT, CUT_SHORT, "parsed"]);
    },
    LIMIT_MS + 5_000,
  );

  it(
    "ends on megabytes of XML that never close a tag",
    async () => {
      expect(await run("long")).toEqual([
        CUT_SHORT,
        CUT_SHORT,
        CUT_SHORT,
        CUT_SHORT,
        "parsed",
        "parsed",
        "parsed",
        "parsed",
      ]);
    },
    LIMIT_MS + 5_000,
  );

  it(
    "answers a truncated XML body, left unparsed like any malformed one",
    async () => {
      const unparsed = [200, { body: null }];
      expect(await run("request")).toEqual([
        unparsed,
        unparsed,
        unparsed,
        unparsed,
        [200, { body: { a: 1 } }],
      ]);
    },
    LIMIT_MS + 5_000,
  );

  it(
    "ends on cookies, ranges, addresses, codings, forms and queries too",
    async () => {
      expect(await run("others")).toBe(7);
    },
    LIMIT_MS + 5_000,
  );
});

describe("parseXmlToObject on elements named like an object's own members", () => {
  it("keeps them as data", () => {
    const { a } = parseXmlToObject(
      "<a><toString>1</toString><constructor>2</constructor><constructor>3</constructor></a>",
    );
    expect(Object.entries(a)).toEqual([
      ["toString", 1],
      ["constructor", [2, 3]],
    ]);
  });

  it("never sets a prototype", () => {
    const { a } = parseXmlToObject(
      "<a><__proto__><admin>true</admin></__proto__><__proto__>1</__proto__></a>",
    );
    expect((a as { admin?: unknown }).admin).toBeUndefined();
    expect(Object.getPrototypeOf(a)).toBe(Object.prototype);
    expect(Object.keys(a)).toEqual(["__proto__"]);
  });
});
