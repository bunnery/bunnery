/**
 * `createJobsApi({ encrypted })`: the API's own OpenAPI document marks the
 * operations an app-level `encryptedRoute()` covers, which the document
 * cannot see (bunnery/bunnery#1353). The marks are held to
 * @bunnery/encryption's own `markEncrypted()`, so the extension's name and
 * value cannot drift from what `encryptedRoute()` writes and what a docs
 * viewer and `bun-client generate` read.
 */
import type { JobsApiConfig, OpenApiDocument } from "../../lib/api/config";
import { BunHttpAdapter } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { encryptedRoute, markEncrypted } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { afterAll, describe, expect, it } from "bun:test";
import { createJobsApi } from "../../lib/api/createJobsApi";
import {
  ENCRYPTION_EXTENSION,
  ENCRYPTION_MEDIA_TYPE,
  encryptionExtension,
} from "../../lib/api/spec/encrypted";
import { ConfigError } from "../../lib/index";
import { apiConfig, openContexts } from "./fixtures";

afterAll(async () => {
  await Promise.all(openContexts.map((jobs) => jobs.close()));
});

/** An API of the fixtures' config, without the live socket. */
function api(overrides: Partial<JobsApiConfig> = {}) {
  return createJobsApi(apiConfig({ websocket: false, ...overrides }));
}

/** An OpenAPI document's `paths`, read for the assertions. */
type Paths = Record<string, Record<string, Record<string, unknown>>>;

/** The operations a document marks, `"get /queues"`, sorted. */
function marked(document: OpenApiDocument | Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const [path, item] of Object.entries(document.paths as Paths))
    for (const [method, operation] of Object.entries(item))
      if (ENCRYPTION_EXTENSION in operation) found.push(`${method} ${path}`);
  return found.sort();
}

/** Every operation of a document, `"get /queues"`, sorted. */
function operations(document: OpenApiDocument): string[] {
  const found: string[] = [];
  for (const [path, item] of Object.entries(document.paths as Paths))
    for (const method of Object.keys(item)) found.push(`${method} ${path}`);
  return found.sort();
}

describe("createJobsApi({ encrypted })", () => {
  it("marks nothing by default", () => {
    expect(marked(api().openapi())).toEqual([]);
  });

  it("with true, marks every operation exactly as markEncrypted() does", () => {
    const plain = api().openapi();
    const document = api({ encrypted: true }).openapi();
    expect(marked(document)).toEqual(operations(plain));
    expect(document).toEqual(markEncrypted(plain));
  });

  it("with paths, marks a whole path and one operation, as markEncrypted() does", () => {
    const paths = ["/queues/{queue}/limits", "post /queues/{queue}/pause"];
    const plain = api().openapi();
    const document = api({ encrypted: { paths } }).openapi();
    expect(marked(document)).toEqual([
      "delete /queues/{queue}/limits",
      "get /queues/{queue}/limits",
      "post /queues/{queue}/pause",
      "put /queues/{queue}/limits",
    ]);
    expect(document).toEqual(markEncrypted(plain, { paths }));
  });

  it("serves the marked document at GET /openapi.json", async () => {
    const marking = api({ encrypted: { paths: ["GET /queues"] } });
    const response = await marking.router.fetch("/openapi.json");
    expect(response.status).toBe(200);
    const served = (await response.json()) as OpenApiDocument;
    expect(marked(served)).toEqual(["get /queues"]);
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

  it("matches the marks a document of the whole app reads from the encryptedRoute() in front", () => {
    const keys = generateEncryptionKeys();
    const decryptor = createDecryptor({
      keys: keys.privateKey,
      audience: "admin",
    });
    const marking = api({ encrypted: true });
    const app = new BunHttpAdapter(0, { logger: () => {} });
    app.use(marking.basePath, encryptedRoute(decryptor));
    app.use(marking.basePath, marking.router);
    const whole = generateOpenApi(app, { title: "app", version: "1" }).document;
    const under = marked(whole)
      .filter((operation) => operation.includes(` ${marking.basePath}/`))
      .map((operation) => operation.replace(` ${marking.basePath}/`, " /"));
    // The whole app's document lists what its generator can see of the API's
    // routes; every one of them is marked in the API's own document too.
    expect(under.length).toBeGreaterThan(0);
    const own = new Set(marked(marking.openapi()));
    expect(under.filter((operation) => !own.has(operation))).toEqual([]);
  });

  describe("refuses, with ConfigError at construction", () => {
    const refused = (
      encrypted: JobsApiConfig["encrypted"],
      message: string,
    ) => {
      expect(() => api({ encrypted })).toThrow(ConfigError);
      expect(() => api({ encrypted })).toThrow(message);
    };

    it("an empty list", () => {
      refused(
        { paths: [] },
        "createJobsApi(): encrypted.paths must list the paths or operations to mark",
      );
    });

    it("a path the document does not have", () => {
      refused(
        { paths: ["/nope"] },
        'createJobsApi(): encrypted.paths has "/nope", but the API\'s document has no path "/nope"',
      );
    });

    it("a path written with basePath, naming the relative one", () => {
      refused(
        { paths: ["/admin/jobs/queues"] },
        'paths are relative to basePath: write "/queues"',
      );
    });

    it("an operation the document does not have", () => {
      refused(
        { paths: ["DELETE /queues"] },
        'createJobsApi(): encrypted.paths has "DELETE /queues", but the API\'s document has no DELETE operation at "/queues"',
      );
    });

    it("an operation readOnly prunes", () => {
      expect(() =>
        api({
          readOnly: true,
          encrypted: { paths: ["PUT /queues/{queue}/limits"] },
        }),
      ).toThrow('has no PUT operation at "/queues/{queue}/limits"');
    });

    it("a method OpenAPI has no operation for, and a path without its slash", () => {
      refused(
        { paths: ["FOO /queues"] },
        'encrypted.paths has "FOO /queues": FOO is not an HTTP method',
      );
      refused({ paths: ["queues"] }, 'a path starts with "/"');
    });

    it("what JavaScript can pass that the types refuse", () => {
      const fromJs = (value: string): JobsApiConfig["encrypted"] =>
        JSON.parse(value) as JobsApiConfig["encrypted"];
      refused(
        fromJs("false"),
        "createJobsApi(): encrypted must be true or { paths: [...] }",
      );
      refused(
        fromJs('{"paths":[1]}'),
        "createJobsApi(): encrypted.paths must be strings",
      );
      refused(fromJs("{}"), "createJobsApi(): encrypted.paths must list");
    });
  });
});
