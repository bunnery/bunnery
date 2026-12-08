/**
 * The upload interceptors' `nonMultipart` option (#882): `"reject"` (the
 * default, as before) answers a request that is not multipart with `400`;
 * `"pass"` hands it to the handler untouched, as multer does
 * (`make-middleware.js` calls `next()` when `type-is` finds no multipart
 * body), so the handler runs with no file and the body the adapter parsed.
 * A request that is multipart but unreadable is refused either way.
 */
import type { NestInterceptor, Type } from "@nestjs/common";
import { BunRequest } from "@kingsleyweb/bun-common";
import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "bun:test";
import { firstValueFrom } from "rxjs";
import {
  AnyFilesInterceptor,
  FileFieldsInterceptor,
  FileInterceptor,
  FilesInterceptor,
  mergeUploadOptions,
  NoFilesInterceptor,
} from "../lib/interceptors";
import type { MulterModuleOptions } from "../lib/MulterModule";
import {
  makeCallHandler,
  makeExecutionContext,
  makeMultipartRequest,
  testServer,
} from "./helpers";

/** A request with `body` as `contentType` (none when `undefined`), parsed as an adapter parses it. */
async function makeRequest(
  contentType: string | undefined,
  body: string | undefined,
): Promise<BunRequest> {
  const request = new Request("http://localhost/upload", {
    method: "POST",
    ...(contentType === undefined
      ? {}
      : { headers: { "content-type": contentType } }),
    ...(body === undefined ? {} : { body }),
  });
  return BunRequest.init(request, testServer, {
    parseBody: true,
    parseCookies: false,
    parseQuery: false,
  });
}

/** Every upload interceptor, built with `options`. */
function every(
  options?: MulterModuleOptions,
): [string, Type<NestInterceptor<unknown, unknown>>][] {
  return [
    ["FileInterceptor", FileInterceptor("doc", options)],
    ["FilesInterceptor", FilesInterceptor("doc", 2, options)],
    [
      "FileFieldsInterceptor",
      FileFieldsInterceptor([{ name: "doc" }], options),
    ],
    ["AnyFilesInterceptor", AnyFilesInterceptor(options)],
    ["NoFilesInterceptor", NoFilesInterceptor(options)],
  ];
}

/** Runs `Interceptor` on `req` (module options `moduleOptions`); the handler's value. */
async function run(
  Interceptor: Type<NestInterceptor<unknown, unknown>>,
  req: BunRequest,
  moduleOptions?: MulterModuleOptions,
): Promise<unknown> {
  const interceptor = new (
    Interceptor as new (
      options?: MulterModuleOptions,
    ) => NestInterceptor<unknown, unknown>
  )(moduleOptions);
  return await firstValueFrom(
    await interceptor.intercept(
      makeExecutionContext(req),
      makeCallHandler("handled"),
    ),
  );
}

describe("a request that is not multipart (#882)", () => {
  it("is rejected with 400 by default, by every interceptor", async () => {
    for (const [name, Interceptor] of every()) {
      const req = await makeRequest("application/json", '{"name":"ada"}');
      const outcome = run(Interceptor, req).then(
        () => `${name}: passed`,
        (error: unknown) =>
          error instanceof BadRequestException
            ? `${name}: ${error.message}`
            : `${name}: ${String(error)}`,
      );
      expect(await outcome).toBe(`${name}: Not a multipart request`);
    }
  });

  it('with nonMultipart: "pass", runs the handler with no file and the parsed body, in every interceptor', async () => {
    for (const [name, Interceptor] of every({ nonMultipart: "pass" })) {
      const req = await makeRequest("application/json", '{"name":"ada"}');
      expect([name, await run(Interceptor, req)]).toEqual([name, "handled"]);
      // What `@UploadedFile()` reads: nothing stored.
      expect([name, req.storageFile, req.storageFiles]).toEqual([
        name,
        undefined,
        [],
      ]);
      expect([name, req.body]).toEqual([name, { name: "ada" }]);
    }
  });

  it('with "pass", lets a bodiless request and a urlencoded form through too', async () => {
    const Interceptor = FileInterceptor("doc", { nonMultipart: "pass" });
    expect(
      await run(Interceptor, await makeRequest(undefined, undefined)),
    ).toBe("handled");
    const form = await makeRequest(
      "application/x-www-form-urlencoded",
      "name=ada",
    );
    expect(await run(Interceptor, form)).toBe("handled");
    expect(form.body).toEqual({ name: "ada" });
  });

  it('with "pass", still reads a multipart request, file and fields', async () => {
    const req = await makeMultipartRequest((fd) => {
      fd.set("doc", new Blob(["%PDF"]), "payslip.pdf");
      fd.set("name", "ada");
    });
    const Interceptor = FileInterceptor("doc", {
      nonMultipart: "pass",
      storageType: "memory",
    });
    expect(await run(Interceptor, req)).toBe("handled");
    expect(req.storageFile).toBeDefined();
    expect((req.body as Record<string, unknown>).name).toBe("ada");
  });

  it('with "pass", still refuses a multipart request it cannot read (no boundary)', async () => {
    const req = await makeRequest("multipart/form-data", "garbage");
    const Interceptor = FileInterceptor("doc", { nonMultipart: "pass" });
    await expect(run(Interceptor, req)).rejects.toThrow(BadRequestException);
  });

  it("takes the module's value, the route's winning, and refuses another at construction", async () => {
    const json = () => makeRequest("application/json", "{}");
    // The module's "pass", the route silent.
    expect(
      await run(FileInterceptor("doc"), await json(), { nonMultipart: "pass" }),
    ).toBe("handled");
    // The route's "reject" over the module's "pass".
    await expect(
      run(FileInterceptor("doc", { nonMultipart: "reject" }), await json(), {
        nonMultipart: "pass",
      }),
    ).rejects.toThrow("Not a multipart request");
    expect(
      () =>
        new (
          FileInterceptor("doc", {
            nonMultipart: "allow" as never,
          }) as new () => unknown
        )(),
    ).toThrow(/nonMultipart must be "reject" or "pass"/);
  });

  it("is not an upload option: mergeUploadOptions leaves it out", () => {
    expect(
      mergeUploadOptions({ nonMultipart: "pass" }, { nonMultipart: "reject" }),
    ).not.toHaveProperty("nonMultipart");
  });
});
