/**
 * Array indices in a query string and an urlencoded body, as Express's
 * extended query parser reads them, and the two places the answer differs
 * from qs's. Run through the adapter's `fetch()`, no socket.
 *
 * ```bash
 * bun 04-request/query-arrays.ts
 * ```
 *
 * - An index from 0 to 19 builds an array. 20 or more, and a numeric key that
 *   is not a plain index (`01`, `-1`), is kept as an object key; an array
 *   holding such a key becomes an object with the same entries.
 * - Repeated keys and `a[]` append, to any length.
 * - A urlencoded body allows more: indices below 100, or below the number of
 *   pairs when the body has more.
 * - Unlike qs: an array keeps its gaps, and 21 or more repeated values stay
 *   an array.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Array indices in queries and urlencoded bodies");

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.get("/q", (req: BunRequest, res: BunResponse) => {
  res.json(req.query);
});
app.post("/form", (req: BunRequest, res: BunResponse) => {
  res.json(req.body);
});

/** What `?search` parses to. JSON shows a gap as `null`. */
async function query(search: string): Promise<unknown> {
  return (await app.fetch(`/q?${search}`)).json();
}

/** What an urlencoded body of `pairs` parses to. */
async function form(pairs: string): Promise<unknown> {
  const res = await app.fetch("/form", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: pairs,
  });
  return res.json();
}

/** `a[i]=v<i>` for each index in `indices`. */
function indexed(indices: number[]): string {
  return indices.map((i) => `a[${i}]=v${i}`).join("&");
}

/* ------------------------------------------------------------------ */
step("Indices 0 to 19 build an array; 20 or more an object");

checkEqual("a[0]=x&a[1]=y", await query("a[0]=x&a[1]=y"), { a: ["x", "y"] });
checkEqual(
  "a[19] is still an index",
  ((await query("a[19]=x")) as { a: unknown[] }).a.length,
  20,
);
checkEqual("a[25]=x is an object key", await query("a[25]=x"), {
  a: { 25: "x" },
});
checkEqual(
  "a[0]=x&a[25]=y: the array becomes an object with the same entries",
  await query("a[0]=x&a[25]=y"),
  { a: { 0: "x", 25: "y" } },
);
checkEqual("a[01] is not a plain index", await query("a[01]=x"), {
  a: { "01": "x" },
});
checkEqual("nor is a[-1]", await query("a[-1]=x"), { a: { "-1": "x" } });

/* ------------------------------------------------------------------ */
step("Repeated keys and a[] append, to any length");

const many = Array.from({ length: 30 }, (_, i) => `tag=t${i}`).join("&");
const tags = ((await query(many)) as { tag: string[] }).tag;
checkEqual(
  "30 repeated keys: an array of 30",
  [Array.isArray(tags), tags.length],
  [true, 30],
);
checkEqual("a[]=x&a[]=y", await query("a[]=x&a[]=y"), { a: ["x", "y"] });

/* ------------------------------------------------------------------ */
step("Unlike qs: gaps are kept, and 21 repeated values stay an array");

const gapped = await query("a[1]=x");
show("a[1]=x", gapped);
checkEqual('an array of length 2, nothing at 0 (qs gives ["x"])', gapped, {
  a: [null, "x"],
});
const twentyOne = Array.from({ length: 21 }, (_, i) => `a=${i}`).join("&");
checkEqual(
  "21 repeated values: an array (qs 6.14.1 makes an object)",
  Array.isArray(((await query(twentyOne)) as { a: unknown }).a),
  true,
);

/* ------------------------------------------------------------------ */
step("An urlencoded body allows more: below 100, or below the pair count");

checkEqual(
  "a[25] in a body is an index",
  Array.isArray(((await form("a[25]=x")) as { a: unknown }).a),
  true,
);
checkEqual(
  "a[99] still is",
  Array.isArray(((await form("a[99]=x")) as { a: unknown }).a),
  true,
);
checkEqual("a[100] is an object key", await form("a[100]=x"), {
  a: { 100: "x" },
});
const pairs = Array.from({ length: 150 }, (_, i) => i);
const big = (await form(indexed(pairs))) as { a: unknown[] };
checkEqual(
  "150 pairs: indices up to 149 build an array",
  [Array.isArray(big.a), big.a.length, big.a[149]],
  [true, 150, "v149"],
);

summary();
