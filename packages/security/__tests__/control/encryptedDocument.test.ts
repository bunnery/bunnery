/**
 * `createSecurityApi({ encrypted })`: the API's own OpenAPI document marks
 * the operations an app-level `encryptedRoute()` covers, which the document
 * cannot see (bunnery/bunnery#1353). The marks are held to
 * @bunnery/encryption's own `markEncrypted()`, so the extension's name and
 * value cannot drift from what `encryptedRoute()` writes and what a docs
 * viewer and `bun-client generate` read.
 */
import type { SecurityApiOptions } from "../../lib/control/index";
import { ConfigError } from "@bunnery/common";
import { markEncrypted } from "@bunnery/encryption/http";
import { describe, expect, it } from "bun:test";
import {
  ENCRYPTION_EXTENSION,
  ENCRYPTION_MEDIA_TYPE,
  encryptionExtension,
} from "../../lib/control/encrypted";
import { testApi } from "./helpers";

/** An OpenAPI document's `paths`, read for the assertions. */
type Paths = Record<string, Record<string, Record<string, unknown>>>;

/** The operations a document marks, `"get /bans"`, sorted. */
function marked(document: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const [path, item] of Object.entries(document.paths as Paths))
    for (const [method, operation] of Object.entries(item))
      if (ENCRYPTION_EXTENSION in operation) found.push(`${method} ${path}`);
  return found.sort();
}

/** Every operation of a document, `"get /bans"`, sorted. */
function operations(document: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const [path, item] of Object.entries(document.paths as Paths))
    for (const method of Object.keys(item)) found.push(`${method} ${path}`);
  return found.sort();
}

/** The API's document with `encrypted`. */
function documentWith(encrypted?: SecurityApiOptions["encrypted"]) {
  return testApi(encrypted === undefined ? {} : { encrypted }).api.openapi();
}

describe("createSecurityApi({ encrypted })", () => {
  it("marks nothing by default", () => {
    expect(marked(documentWith())).toEqual([]);
  });

  it("with true, marks every operation exactly as markEncrypted() does", () => {
    const plain = documentWith();
    const document = documentWith(true);
    expect(marked(document)).toEqual(operations(plain));
    expect(document).toEqual(markEncrypted(plain));
  });

  it("with paths, marks a whole path and one operation, as markEncrypted() does", () => {
    const paths = ["/bans", "GET /meta"];
    const plain = documentWith();
    const document = documentWith({ paths });
    const bans = Object.keys((plain.paths as Paths)["/bans"]).map(
      (method) => `${method} /bans`,
    );
    expect(marked(document)).toEqual([...bans, "get /meta"].sort());
    expect(document).toEqual(markEncrypted(plain, { paths }));
  });

  it("serves the marked document at GET /openapi.json", async () => {
    const { call } = testApi({ encrypted: { paths: ["POST /bans"] } });
    const answer = await call("GET", "/openapi.json");
    expect(answer.status).toBe(200);
    expect(marked(answer.body as Record<string, unknown>)).toEqual([
      "post /bans",
    ]);
  });

  it("writes the extension and media type @bunnery/encryption writes", () => {
    const probe = markEncrypted({
      openapi: "3.1.0",
      paths: { "/x": { get: {} } },
    });
    const [[name, value]] = Object.entries((probe.paths as Paths)["/x"].get);
    expect(name).toBe(ENCRYPTION_EXTENSION);
    expect(value).toEqual(encryptionExtension());
    expect(encryptionExtension()).toEqual({ mediaType: ENCRYPTION_MEDIA_TYPE });
  });

  describe("refuses, with ConfigError at construction", () => {
    const refused = (
      encrypted: SecurityApiOptions["encrypted"],
      message: string,
    ) => {
      expect(() => testApi({ encrypted })).toThrow(ConfigError);
      expect(() => testApi({ encrypted })).toThrow(message);
    };

    it("an empty list", () => {
      refused(
        { paths: [] },
        "createSecurityApi(): encrypted.paths must list the paths or operations to mark",
      );
    });

    it("a path the document does not have", () => {
      refused(
        { paths: ["/nope"] },
        'createSecurityApi(): encrypted.paths has "/nope", but the API\'s document has no path "/nope"',
      );
    });

    it("a path written with basePath, naming the relative one", () => {
      refused(
        { paths: ["/security/api/bans"] },
        'paths are relative to basePath: write "/bans"',
      );
    });

    it("an operation the document does not have", () => {
      refused(
        { paths: ["PUT /bans"] },
        'createSecurityApi(): encrypted.paths has "PUT /bans", but the API\'s document has no PUT operation at "/bans"',
      );
    });

    it("a method OpenAPI has no operation for, and a path without its slash", () => {
      refused(
        { paths: ["FOO /bans"] },
        'encrypted.paths has "FOO /bans": FOO is not an HTTP method',
      );
      refused({ paths: ["bans"] }, 'a path starts with "/"');
    });

    it("what JavaScript can pass that the types refuse", () => {
      const fromJs = (value: string): SecurityApiOptions["encrypted"] =>
        JSON.parse(value) as SecurityApiOptions["encrypted"];
      refused(
        fromJs("false"),
        "createSecurityApi(): encrypted must be true or { paths: [...] }",
      );
      refused(
        fromJs('{"paths":[1]}'),
        "createSecurityApi(): encrypted.paths must be strings",
      );
    });
  });
});
