import { describe, expect, it } from "bun:test";
import { BunRouter } from "../lib/BunRouter";
import { makeRequest } from "./helpers";

/** The packages a fresh process has loaded after running `code`. */
async function packagesLoadedAfter(code: string): Promise<string[]> {
  const index = new URL("../lib/index.ts", import.meta.url).pathname;
  const proc = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const m = await import(${JSON.stringify(index)}); ${code}; console.log(JSON.stringify(Object.keys(require.cache)));`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const paths = JSON.parse(await new Response(proc.stdout).text()) as string[];
  expect(await proc.exited).toBe(0);
  return [
    ...new Set(
      paths
        .filter((path) => path.includes("/node_modules/"))
        .map((path) => path.split("/node_modules/").at(-1)!.split("/")[0]),
    ),
  ];
}

describe("content negotiation on a request", () => {
  it("answers as Express 5's req.accepts*", async () => {
    const req = await makeRequest({
      headers: {
        accept: "text/html;q=0.8, application/json",
        "accept-encoding": "gzip;q=0.5, br",
        "accept-charset": "utf-8, iso-8859-1;q=0.2",
        "accept-language": "en-GB, fr;q=0.4",
      },
    });
    expect(req.accepts("html", "json")).toBe("json");
    expect(req.accepts(["html", "json"])).toBe("json");
    expect(req.acceptsTypes("text/html")).toBe("text/html");
    expect(req.acceptsType("png")).toBe(false);
    expect(req.accepts()).toEqual(["application/json", "text/html"]);
    expect(req.acceptsEncodings("gzip", "br")).toBe("br");
    expect(req.acceptsEncoding()).toEqual(["br", "gzip", "identity"]);
    expect(req.acceptsCharsets(["iso-8859-1"])).toBe("iso-8859-1");
    expect(req.acceptsCharset("utf-16")).toBe(false);
    expect(req.acceptsLanguages("fr", "en")).toBe("en");
    expect(req.acceptsLanguage()).toEqual(["en-GB", "fr"]);
  });

  it("parameters after q count, as in accepts 2.0", async () => {
    // accepts 1.3.8 stopped at q, so text/html;q=0.9;level=1 matched any
    // text/html; accepts 2.0 keeps level=1 and needs the offer to carry it.
    const req = await makeRequest({
      headers: { accept: "text/html;q=0.9;level=1" },
    });
    expect(req.accepts("text/html")).toBe(false);
    expect(req.accepts("text/html;level=1")).toBe("text/html;level=1");
  });

  it("no Accept header takes the first offer; an empty one accepts nothing listed", async () => {
    const none = await makeRequest();
    expect(none.accepts("json", "html")).toBe("json");
    expect(none.accepts()).toEqual(["*/*"]);
    const empty = await makeRequest({ headers: { accept: "" } });
    expect(empty.accepts("json")).toBe("json");
    expect(empty.accepts()).toEqual([]);
  });

  it("reads req.headers once it is built, so an edit there is honoured", async () => {
    const req = await makeRequest({ headers: { accept: "text/html" } });
    expect(req.accepts("json", "html")).toBe("html");
    req.headers.accept = "application/json";
    expect(req.accepts("json", "html")).toBe("json");
    req.headers = { accept: ["text/plain", "application/json;q=0.1"] };
    expect(req.accepts("json", "text")).toBe("text");
  });

  it("a long header is answered the same each time", async () => {
    const accept = `${Array.from({ length: 200 }, (_, i) => `x/y${i}`).join(", ")}, application/json`;
    expect(accept.length).toBeGreaterThan(512);
    for (let i = 0; i < 3; i++) {
      const req = await makeRequest({ headers: { accept } });
      expect(req.accepts("html", "json")).toBe("json");
    }
  });

  it("many distinct headers keep their own answers", async () => {
    for (let i = 0; i < 1_000; i++) {
      const req = await makeRequest({
        headers: {
          accept: `text/html;q=0.${(i % 9) + 1}, application/json;q=0.5, x/${i}`,
        },
      });
      expect(req.accepts("json", "html")).toBe(
        (i % 9) + 1 >= 5 ? "html" : "json",
      );
    }
  });

  it("req.is and a body parser's type match without type-is", async () => {
    const router = new BunRouter();
    router.post("/is", (req, res) => {
      res.json({
        json: req.is("json"),
        plus: req.is("+json"),
        text: req.is("text/*"),
        none: req.is("html"),
      });
    });
    const res = await router.fetch("/is", {
      method: "POST",
      headers: { "content-type": "application/vnd.api+json; charset=utf-8" },
      body: "{}",
    });
    expect(await res.json()).toEqual({
      json: false,
      plus: "application/vnd.api+json",
      text: false,
      none: false,
    });
  });

  it("res.format and res.redirect negotiate", async () => {
    const router = new BunRouter();
    router.get("/format", (_req, res) => {
      res.format({
        text: () => res.send("text"),
        json: () => res.send({ ok: true }),
      });
    });
    router.get("/go", (_req, res) => res.redirect("/there"));
    const json = await router.fetch("/format", {
      headers: { accept: "application/json" },
    });
    expect(json.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    const html = await router.fetch("/go", {
      headers: { accept: "text/html" },
    });
    expect(html.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const plain = await router.fetch("/go", {
      headers: { accept: "text/plain" },
    });
    expect(plain.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });

  it("negotiating and matching load no package", async () => {
    const loaded = await packagesLoadedAfter(`
      const r = { headers: { accept: "text/html, application/json;q=0.9", "accept-language": "en", "content-type": "application/json", "content-length": "2" } };
      m.accepts(r).types(["json", "html", "csv", "png", "svg"]);
      m.accepts(r).languages("en");
      m.typeIs(r, ["json", "urlencoded", "multipart", "+json", "text/*", "html"]);
      m.typeIs.is("text/plain", "txt");
      m.getMimeFromStr("json");
    `);
    for (const name of [
      "accepts",
      "negotiator",
      "type-is",
      "mime-types",
      "mime-db",
      "mime",
      "content-type",
      "media-typer",
    ]) {
      expect(loaded, name).not.toContain(name);
    }
    // The control: an extension outside the built-in table loads mime's.
    expect(
      await packagesLoadedAfter(
        `m.accepts({ headers: { accept: "*/*" } }).types(["docx"])`,
      ),
    ).toContain("mime");
  });
});
