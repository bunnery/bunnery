/**
 * A status that declares bodies of several kinds (#1127): the generated zod
 * and arktype modules write a schema per media type (`responseMedia`), JSON
 * its schema and text a string, leaving a binary one out, and the client
 * checks the body that arrives by its `Content-Type`. A drifted JSON body is
 * caught with its path; the CSV, the PNG and an undeclared HTML page are not
 * checked against the JSON schema; a status's `responses` entry wins over its
 * `responseMedia`.
 */
import type { SchemaSource } from "../../lib/index";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import * as z from "zod/mini";
import { generateRoutes, loadDocuments } from "../../lib/codegen/index";
import { createClient } from "../../lib/index";
import { schemasFromArktype } from "../../lib/arktype";
import { schemasFromZod } from "../../lib/zod";
import { buildRouter } from "./fixtures/mixedMedia";

const FIXTURES = join(import.meta.dir, "fixtures");
const LOADS = join(import.meta.dir, `.response-media-load-${process.pid}`);

afterAll(() => rm(LOADS, { recursive: true, force: true }));

/** The route map, the zod module and the arktype module for the fixture, written to {@link LOADS}. */
async function generated(): Promise<{
  zod: string;
  arktype: string;
  manifest: object;
}> {
  const loaded = await loadDocuments({
    module: join(FIXTURES, "mixedMedia.ts"),
    export: "app",
  });
  const result = generateRoutes(loaded.openapi, {
    zod: { flavour: "mini", routesModule: "./mixed.gen" },
    arktype: { routesModule: "./mixed.gen" },
  });
  expect(result.zod!.warnings).toEqual([]);
  expect(result.arktype!.warnings).toEqual([]);
  await mkdir(LOADS, { recursive: true });
  const local = (code: string) =>
    code
      .replace("@bunnery/client/zod", "../../../lib/zod")
      .replace("@bunnery/client/arktype", "../../../lib/arktype")
      .replace('from "@bunnery/client"', 'from "../../../lib/index"');
  await writeFile(join(LOADS, "mixed.gen.ts"), local(result.code));
  await writeFile(join(LOADS, "mixed.zod.gen.ts"), local(result.zod!.code));
  await writeFile(
    join(LOADS, "mixed.arktype.gen.ts"),
    local(result.arktype!.code),
  );
  const routes = (await import(join(LOADS, "mixed.gen.ts"))) as {
    manifest: object;
  };
  return {
    zod: join(LOADS, "mixed.zod.gen.ts"),
    arktype: join(LOADS, "mixed.arktype.gen.ts"),
    manifest: routes.manifest,
  };
}

const modules = generated();

/** The route map's shape, as far as these calls read it. */
interface Routes {
  "GET /report": {
    params: Record<never, never>;
    query: { as: "json" | "drift" | "csv" | "png" | "html" };
    headers: Record<never, never>;
    body: undefined;
    responses: { 200: unknown };
  };
}

/** A client over the fixture router with `schemas`, and the warnings it logs. */
function clientOf(schemas: () => Promise<unknown>, manifest?: object) {
  const router = buildRouter();
  const warnings: string[] = [];
  const api = createClient<Routes>({
    baseUrl: "http://app.test",
    fetch: (request) => router.fetch(request),
    ...(manifest === undefined ? {} : { manifest: manifest as never }),
    retry: false,
    mode: "development",
    schemas: schemas as () => Promise<SchemaSource<Routes>>,
    logger: {
      warn: (message: string) => void warnings.push(message),
      error: () => {},
      debug: () => {},
    },
  });
  return { api, warnings };
}

describe.each(["zod", "arktype"] as const)(
  "the generated %s module",
  (flavour) => {
    it("writes a schema per media type for the mixed status: JSON and CSV, not the PNG", async () => {
      const { schemas } = (await import((await modules)[flavour])) as {
        schemas: Record<
          string,
          {
            responses?: Record<number, unknown>;
            responseMedia?: Record<number, Record<string, unknown>>;
          }
        >;
      };
      const route = schemas["GET /report"];
      expect(route.responses).toBeUndefined();
      expect(Object.keys(route.responseMedia![200])).toEqual([
        "application/json",
        "text/csv",
      ]);
    });

    it("catches a drifted JSON body with its path, and leaves the CSV, the PNG and an undeclared type unchecked", async () => {
      const generatedModules = await modules;
      const { api, warnings } = clientOf(
        () => import(generatedModules[flavour]),
        generatedModules.manifest,
      );

      const json = await api.get("/report", {
        query: { as: "json" },
        accept: "application/json",
      });
      expect(json.ok && json.data).toEqual({ id: "r1", total: 3 });
      expect(warnings).toEqual([]);

      const drift = await api.get("/report", {
        query: { as: "drift" },
        accept: "application/json",
      });
      expect(drift.ok).toBe(true);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(
        "GET /report response 200 failed validation",
      );
      expect(warnings[0]).toContain("response.id");
      warnings.length = 0;

      for (const as of ["csv", "png", "html"] as const) {
        const answer = await api.get("/report", { query: { as } });
        expect(answer.ok).toBe(true);
      }
      expect(warnings).toEqual([]);
    });
  },
);

describe("RouteSchemas.responseMedia, written by hand", () => {
  const Report = z.object({ id: z.string(), total: z.number() });

  it("a status's `responses` entry wins over its `responseMedia`", async () => {
    // `responses` accepts any object, so the drifted body passes it.
    const both = clientOf(async () => ({
      schemas: schemasFromZod<Routes>({
        "GET /report": {
          responses: { 200: z.looseObject({}) },
          responseMedia: { 200: { "application/json": Report } },
        },
      }),
    }));
    await both.api.get("/report", { query: { as: "drift" } });
    expect(both.warnings).toEqual([]);

    // The control: `responseMedia` alone catches it.
    const media = clientOf(async () => ({
      schemas: schemasFromZod<Routes>({
        "GET /report": {
          responseMedia: { 200: { "application/json": Report } },
        },
      }),
    }));
    await media.api.get("/report", { query: { as: "drift" } });
    expect(media.warnings).toHaveLength(1);
    expect(media.warnings[0]).toContain("response.id");
  });

  it("matches the media type without its parameters and case: application/json; charset=utf-8", async () => {
    const seen: string[] = [];
    const { api, warnings } = clientOf(async () => ({
      schemas: {
        "GET /report": {
          responseMedia: {
            200: {
              "application/json": {
                "~standard": {
                  version: 1,
                  vendor: "test",
                  validate: (value: unknown) => {
                    seen.push(JSON.stringify(value));
                    return { value };
                  },
                },
              },
            },
          },
        },
      },
    }));
    await api.get("/report", { query: { as: "json" } });
    await api.get("/report", { query: { as: "csv" } });
    expect(seen).toEqual(['{"id":"r1","total":3}']);
    expect(warnings).toEqual([]);
  });

  it("schemasFromZod and schemasFromArktype refuse a media type's value that is not a schema", () => {
    expect(() =>
      schemasFromZod<Routes>({
        "GET /report": {
          responseMedia: { 200: { "text/csv": "string" as never } },
        },
      }),
    ).toThrow(
      'schemasFromZod(): GET /report response 200 "text/csv" is not a zod 4 schema (or null)',
    );
    expect(() =>
      schemasFromArktype<Routes>({
        "GET /report": { responseMedia: { 200: "text/csv" as never } },
      }),
    ).toThrow(
      "schemasFromArktype(): GET /report response 200 media is not an object of schemas by media type",
    );
  });
});
