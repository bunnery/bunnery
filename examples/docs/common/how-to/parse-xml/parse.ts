import type { XmlElement, XmlNode } from "@bunnery/common";
import { BunRouter, parseXmlToObject, validate } from "@bunnery/common";
import { z } from "zod";

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Corner Bakery news</title>
    <item>
      <title>Rye is back</title>
      <link>https://example.com/rye</link>
      <category domain="menu">bread</category>
    </item>
    <item>
      <title>Open on Sunday &amp; Monday</title>
      <link>https://example.com/hours</link>
    </item>
  </channel>
</rss>`;

type Node = XmlNode<string> | undefined;
type Element = XmlElement<string>;

// An element's own text, or "".
function text(node: Node) {
  return typeof node === "string" ? node : "";
}
// An element, not text and not a list of siblings.
function isElement(node: Node): node is Element {
  return typeof node === "object" && !Array.isArray(node);
}
const element = (node: Node) => (isElement(node) ? node : {});
// One element, or several of the same name: always a list.
const list = (node: Node) =>
  (node === undefined ? [] : [node].flat()).filter(isElement);

// Keep every value as text: "2.0" stays "2.0".
const strings = { parsePrimitives: false } as const;
const doc = parseXmlToObject(feed, strings);
const rss = element(doc.rss);
const channel = element(rss.channel);
const title = text(channel.title);
const version = text(rss["@_version"]);
console.log(`${title} (RSS ${version})`);

for (const item of list(channel.item)) {
  console.log(`- ${text(item.title)}: ${text(item.link)}`);
  for (const category of list(item.category)) {
    const name = text(category["#text"]);
    const domain = text(category["@_domain"]);
    console.log(`  in ${name}, from ${domain}`);
  }
}

// By default, text that looks like a number becomes one.
const parcel = "<parcel><zip>01234</zip></parcel>";
const coerced = parseXmlToObject(parcel);
const kept = parseXmlToObject(parcel, strings);
console.log(JSON.stringify(coerced));
console.log(JSON.stringify(kept));

// Escape text before you put it in XML of your own.
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");

// A route that reads XML, checks it, and answers XML.
const Item = z.object({ item: z.string() });
const Order = z.object({ order: Item });
const app = new BunRouter();
app.post("/orders", validate({ body: Order }), (req, res) => {
  const item = escape(req.body.order.item);
  res.type("xml").send(`<received item="${item}"/>`);
});

const answer = await app.fetch("/orders", {
  method: "POST",
  headers: { "content-type": "application/xml" },
  body: "<order><item>rye &amp; seeds</item></order>",
});
const type = answer.headers.get("content-type");
console.log(answer.status, type);
console.log(await answer.text());
