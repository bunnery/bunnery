/**
 * The signature base's components (RFC 9421 §2.1, §2.2), the RFC's own
 * examples for each derived component, and every error §2.5 requires.
 */
import { describe, expect, it } from "bun:test";
import { signatureBase } from "../lib";

/** A base over `components` for a request to `url`, its parameters empty. */
function base(
  components: string[],
  url = "https://www.example.com/path?param=value",
  init: RequestInit = {},
): string {
  return signatureBase(new Request(url, init), { components, params: {} });
}

/** The first line of a base: the one component's. */
function line(component: string, url?: string, init?: RequestInit): string {
  return base([component], url, init).split("\n")[0];
}

describe("derived components, as RFC 9421 §2.2's examples give them", () => {
  it("@method", () => {
    expect(line("@method", undefined, { method: "POST" })).toBe(
      '"@method": POST',
    );
  });

  it("@target-uri", () => {
    expect(line("@target-uri")).toBe(
      '"@target-uri": https://www.example.com/path?param=value',
    );
  });

  it("@authority, lower case and without the default port", () => {
    expect(line("@authority")).toBe('"@authority": www.example.com');
    expect(line("@authority", "https://WWW.Example.COM:443/x")).toBe(
      '"@authority": www.example.com',
    );
    expect(line("@authority", "https://www.example.com:8443/x")).toBe(
      '"@authority": www.example.com:8443',
    );
  });

  it("@scheme", () => {
    expect(line("@scheme", "http://www.example.com/path")).toBe(
      '"@scheme": http',
    );
  });

  it("@request-target", () => {
    expect(line("@request-target")).toBe(
      '"@request-target": /path?param=value',
    );
  });

  it("@path, before percent-decoding", () => {
    expect(line("@path")).toBe('"@path": /path');
    expect(line("@path", "https://x.test/a%2Fb/c%7e")).toBe(
      '"@path": /a%2Fb/c%7e',
    );
  });

  it("@query, and a lone ? without one", () => {
    expect(
      line(
        "@query",
        "https://www.example.com/path?param=value&foo=bar&baz=bat%2Dman",
      ),
    ).toBe('"@query": ?param=value&foo=bar&baz=bat%2Dman');
    expect(line("@query", "https://www.example.com/path?queryString")).toBe(
      '"@query": ?queryString',
    );
    expect(line("@query", "https://www.example.com/path")).toBe('"@query": ?');
    expect(line("@query", "https://www.example.com/path?")).toBe('"@query": ?');
  });

  it("drops a fragment, which is never sent", () => {
    expect(line("@target-uri", "https://www.example.com/path?a=1#frag")).toBe(
      '"@target-uri": https://www.example.com/path?a=1',
    );
  });
});

describe("fields", () => {
  it("are named in lower case and give their value trimmed", () => {
    const headers = new Headers({ "X-Example": "  value  " });
    expect(
      signatureBase(
        { method: "GET", url: "https://x.test/", headers },
        { components: ["x-example"], params: {} },
      ).split("\n")[0],
    ).toBe('"x-example": value');
  });

  it("join several instances with a comma and a space (RFC 9421 §2.1)", () => {
    const headers = new Headers();
    headers.append("x-list", "one");
    headers.append("x-list", "two");
    expect(
      signatureBase(
        { method: "GET", url: "https://x.test/", headers },
        { components: ["x-list"], params: {} },
      ).split("\n")[0],
    ).toBe('"x-list": one, two');
  });
});

describe("the last line", () => {
  it("is @signature-params, with no line feed after it", () => {
    expect(
      signatureBase(new Request("https://x.test/"), {
        components: ["@method"],
        params: { created: 1, keyid: "k1" },
      }),
    ).toBe(
      '"@method": GET\n"@signature-params": ("@method");created=1;keyid="k1"',
    );
  });

  it("is the received value when given, verbatim", () => {
    expect(
      signatureBase(new Request("https://x.test/"), {
        components: [],
        params: {},
        value: '();keyid="k";created=2;x="unknown"',
      }),
    ).toBe('"@signature-params": ();keyid="k";created=2;x="unknown"');
  });
});

describe("errors RFC 9421 §2.5 requires", () => {
  const request = new Request("https://x.test/", { headers: { a: "1" } });
  const fails = (components: string[]) => () =>
    signatureBase(request, { components, params: {}, value: "()" });

  it("a covered field the message does not have", () => {
    expect(fails(["x-missing"])).toThrow(
      'the field "x-missing" is covered but not in the message',
    );
  });

  it("a component listed twice", () => {
    expect(fails(["@method", "@method"])).toThrow(
      'the component "@method" is listed twice',
    );
  });

  it("@signature-params among the components", () => {
    expect(fails(["@signature-params"])).toThrow(
      '"@signature-params" is always the last line of the signature base, and may not be listed as a component',
    );
  });

  it("a component not supported, and one not in lower case", () => {
    expect(fails(["@status"])).toThrow(
      'the component "@status" is not supported',
    );
    expect(fails(["@query-param"])).toThrow(
      'the component "@query-param" is not supported',
    );
    expect(fails(["Content-Type"])).toThrow(
      '"Content-Type" is not a component name',
    );
  });

  it("a value that is not printable ASCII, so no line can be forged", () => {
    const sneaky = {
      method: "GET",
      url: "https://x.test/",
      headers: { get: () => 'ok\n"@method": POST' },
    };
    expect(() =>
      signatureBase(sneaky, { components: ["x-a"], params: {} }),
    ).toThrow('the value of "x-a" holds a character a signature base may not');
    const accented = { ...sneaky, headers: { get: () => "caf\u00E9" } };
    expect(() =>
      signatureBase(accented, { components: ["x-a"], params: {} }),
    ).toThrow("only printable ASCII");
  });

  it("a url that is not absolute", () => {
    expect(() =>
      signatureBase(
        { method: "GET", url: "/relative", headers: new Headers() },
        { components: ["@path"], params: {} },
      ),
    ).toThrow('the message\'s url "/relative" is not an absolute URL');
  });
});
