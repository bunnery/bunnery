/**
 * What `parserTermination.test.ts` runs in a child process, so a parser that
 * never returns is killed there instead of hanging the test run. The case is
 * the first argument; the result is one JSON line on stdout.
 */
import { Buffer } from "node:buffer";
import process from "node:process";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRequest } from "../lib/BunRequest";
import { parseBufferedMultipart } from "../lib/multipart/buffered";
import {
  parseContentCodings,
  parseCookie,
  parseIpAddress,
  parseXmlToObject,
  rangeParser,
} from "../lib/utils/native";
import { testServer } from "./helpers";

/** Documents that between them reach every branch of the XML parser. */
const XML = [
  `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE r [<!ENTITY a "b">]><!-- c --><r a="1" b='x&amp;y' c = "z" d=e f><i k="v"/><i>2</i></r>`,
  `<s:e xmlns:s="urn:x"><![CDATA[<raw> & ]]>t &#65; &#x42; &lt;<?pi data?><!-- a > b --><n>true</n\n></s:e>\n<!-- end -->`,
  `<a><b><c d="1"><e/></c></b><b/>text<b x = y z/></a>`,
];

/** Other text a client controls, and what reads it. */
const OTHERS: [read: (text: string) => unknown, text: string][] = [
  [
    (text) => parseCookie(text),
    'a=1; b="q;x"; c=%20%zz; s=s%3Av.sig; =x; ;a=2; "',
  ],
  [(text) => rangeParser(1000, text), "bytes=0-1,5-9, -3,7-,a-b,--,9-1"],
  [(text) => parseIpAddress(text), "::ffff:1.2.3.4%eth0"],
  [(text) => parseIpAddress(text), "1:2:3:4:5:6:0x7f.1"],
  [(text) => parseContentCodings(text), "gzip, br ,, deflate;q=1"],
  [
    (text) =>
      parseBufferedMultipart(
        Buffer.from(text),
        "multipart/form-data; boundary=B",
      ),
    '--B\r\nContent-Disposition: form-data; name="a[b][0]"\r\n\r\nv\r\n--B\r\nContent-Disposition: form-data; name="f"; filename="x"\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nfile\r\n--B--\r\n',
  ],
  [
    (text) =>
      new BunRequest(new Request(`http://h/x?${text}`), testServer, {
        parseBody: false,
        parseCookies: false,
      }).query,
    "a=1&b[c][0]=2&b[c][]=3&d.e=4&%5Bx%5D=%zz&f=+%20&[]=&a[",
  ],
];

/** Calls `read` with every prefix and every suffix of `text`. */
function eachCut(text: string, read: (cut: string) => unknown): void {
  for (let at = 0; at <= text.length; at++) {
    read(text.slice(0, at));
    read(text.slice(at));
  }
}

/** `read(text)`, or the message of what it threw. */
function outcome(read: (text: string) => unknown, text: string): unknown {
  try {
    return read(text);
  } catch (error) {
    return (error as Error).message;
  }
}

const CASES: Record<string, () => unknown> = {
  /** Every cut of every document: each parses, or throws one of two errors. */
  xml: () => {
    const seen = new Set<string>();
    for (const document of XML) {
      for (const options of [{}, { ignoreAttributes: true }]) {
        eachCut(document, (cut) => {
          const result = outcome((xml) => parseXmlToObject(xml, options), cut);
          seen.add(typeof result === "string" ? result : "parsed");
        });
      }
    }
    return [...seen].sort();
  },
  /** Megabytes that never close a tag: done only if parsing is linear. */
  long: () =>
    ["<a ", "<a b=", `<a b="`, "<", "a='1' ", "&#x1;", "<!--", "</a>"].map(
      (part) => {
        const xml = `<r>${part.repeat(2_000_000 / part.length)}`;
        const result = outcome(parseXmlToObject, xml);
        return typeof result === "string" ? result : "parsed";
      },
    ),
  /** A truncated XML body, sent to an adapter that is asked again after it. */
  request: async () => {
    const app = new BunHttpAdapter();
    app.post("/", (req, res) => res.json({ body: req.body ?? null }));
    const answers: unknown[] = [];
    for (const body of ["<a", `<a b="`, "<a><", "<a><S", "<a>1</a>"]) {
      const response = await app.fetch("/", {
        method: "POST",
        headers: { "content-type": "application/xml" },
        body,
      });
      const text = await response.text();
      answers.push([
        response.status,
        response.ok ? (JSON.parse(text) as unknown) : null,
      ]);
    }
    return answers;
  },
  /** Every cut of the other texts {@link OTHERS} lists. */
  others: () => {
    for (const [read, text] of OTHERS) {
      eachCut(text, (cut) => outcome(read, cut));
    }
    return OTHERS.length;
  },
};

console.log(JSON.stringify(await CASES[process.argv[2]]()));
process.exit(0);
