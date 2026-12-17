/**
 * Every kind of reply a Nest handler gives, on an `@Encrypted()` route: files,
 * server-sent events, streams, replies without a body, redirects, cached ones,
 * and uploads with their limits. The client reads each as it would without
 * encryption, and nothing of it is readable on the way. Then what cannot be
 * covered, and a server that closes.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunRequest, BunResponse, BunRouter } from "@bunnery/common";
import type { MessageEvent } from "@nestjs/common";
import type { MemoryStorageFile } from "../lib";
import { memoryDriver } from "@bunnery/cache";
import { compression, createTestLogger } from "@bunnery/common";
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  ParseFilePipeBuilder,
  Post,
  Redirect,
  Req,
  Res,
  Sse,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from "@nestjs/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { concatMap, from, of, throwError, timer } from "rxjs";
import { map } from "rxjs/operators";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunCacheInterceptor, BunCacheModule, CacheTTL } from "../lib/cache";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { FileInterceptor, FilesInterceptor } from "../lib/interceptors";
import {
  closeAll,
  failureOf,
  json,
  KEYS,
  MEDIA_TYPE,
  MESSAGE_HEADER,
  moduleWith,
  read,
  start,
} from "./encryptionFixtures";
import "reflect-metadata";

afterEach(closeAll);

const SECRET = "marker-4242-4242";

/** How often the cached handler ran. */
let computed = 0;

@Controller()
@Encrypted()
class RepliesController {
  @Get("file")
  @Header("content-disposition", 'attachment; filename="report.txt"')
  file() {
    return new StreamableFile(Buffer.from(`file ${SECRET}`), {
      type: "text/plain",
    });
  }

  @Get("large-file")
  largeFile() {
    const part = Buffer.from(`${SECRET} `.repeat(5000));
    return new StreamableFile(
      Readable.from(Array.from({ length: 10 }, () => part)),
    );
  }

  @Sse("events")
  events() {
    return from([1, 2, 3]).pipe(
      concatMap((n) =>
        timer(5).pipe(map((): MessageEvent => ({ data: { n, SECRET } }))),
      ),
    );
  }

  @Sse("broken-events")
  brokenEvents() {
    return from([
      of({ data: "one" }),
      throwError(() => new Error("gone")),
    ]).pipe(concatMap((one) => one));
  }

  @Get("written")
  written(@Res() res: BunResponse) {
    res.type("application/x-ndjson");
    res.write(`{"a":"${SECRET}"}\n`);
    res.write('{"b":2}\n');
    void res.end();
  }

  @Get("object")
  object() {
    return { SECRET };
  }

  @Get("text")
  text() {
    return SECRET;
  }

  @Get("nothing")
  nothing() {}

  @Post("empty")
  @HttpCode(204)
  empty() {}

  @Get("moved")
  @Redirect("/elsewhere", 302)
  moved() {}

  @Get("cached")
  @UseInterceptors(BunCacheInterceptor)
  @CacheTTL(60_000)
  cached() {
    return { computed: ++computed, SECRET };
  }
}

const Replies = moduleWith({
  controllers: [RepliesController],
  imports: [BunCacheModule.forRoot({ driver: memoryDriver() })],
});

/** The same, where a plain request is answered too. */
const Lenient = moduleWith(
  {
    controllers: [RepliesController],
    imports: [BunCacheModule.forRoot({ driver: memoryDriver() })],
  },
  EncryptionModule.forRoot({ keys: KEYS.privateKey, required: false }),
);

describe("a reply", () => {
  it.each<[path: string, body: unknown]>([
    ["/file", `file ${SECRET}`],
    ["/large-file", `${SECRET} `.repeat(50_000)],
    ["/written", `{"a":"${SECRET}"}\n{"b":2}\n`],
    ["/object", { SECRET }],
    ["/text", SECRET],
  ])(
    "%s arrives as a plain one does, and cannot be read on the way",
    async (path, body) => {
      const { adapter, call, wire } = await start(Lenient);
      const response = await call(path);
      const plain = await adapter.fetch(path);
      for (const name of ["content-type", "content-disposition"])
        expect(response.headers.get(name)).toBe(plain.headers.get(name));
      expect(await read(response)).toEqual([200, true, body]);
      expect(await plain.text()).toContain(SECRET); // control
      expect(wire[0].headers.get("content-type")).toBe(MEDIA_TYPE);
      expect(await wire[0].seen).not.toContain(SECRET);
    },
  );

  it("without a body carries its sealed status in a header", async () => {
    const { call, wire } = await start(Replies);
    const head = await call("/object", { method: "HEAD" });
    expect([head.status, head.encrypted, await head.text()]).toEqual([
      200,
      true,
      "",
    ]);
    expect(await read(await call("/empty", { method: "POST" }))).toEqual([
      204,
      true,
      "",
    ]);
    expect(wire.map(({ headers }) => headers.has(MESSAGE_HEADER))).toEqual([
      true,
      true,
    ]);
    // An empty 200, and a redirect, whose address stays readable.
    expect(await read(await call("/nothing"))).toEqual([200, true, ""]);
    const moved = await call("/moved", { redirect: "manual" });
    expect([
      moved.status,
      moved.encrypted,
      moved.headers.get("location"),
    ]).toEqual([302, true, "/elsewhere"]);
  });

  it("of server-sent events arrives event by event", async () => {
    const { call, wire } = await start(Replies);
    const response = await call("/events");
    expect(response.encrypted).toBe(true);
    expect(response.headers.get("content-type")).toStartWith(
      "text/event-stream",
    );
    const reader = response.body!.getReader();
    const chunks: string[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(new TextDecoder().decode(value));
    }
    const events = [...(chunks.join("").match(/data: .*/g) ?? [])];
    expect(events).toEqual(
      [1, 2, 3].map((n) => `data: ${JSON.stringify({ n, SECRET })}`),
    );
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(await wire[0].seen).not.toContain(SECRET);
  });

  it("of server-sent events that fail says so in an encrypted event", async () => {
    const { call, wire } = await start(Replies);
    const response = await call("/broken-events");
    expect(await response.text()).toMatch(/data: one[\s\S]*event: error/);
    expect(await wire[0].seen).not.toContain("event: error");
  });

  it("from the cache is encrypted for each reader", async () => {
    computed = 0;
    const { call, wire } = await start(Replies);
    const replies = [await call("/cached"), await call("/cached")];
    for (const reply of replies)
      expect(await read(reply)).toEqual([200, true, { computed: 1, SECRET }]);
    const [first, second] = await Promise.all(wire.map(({ seen }) => seen));
    expect(first).not.toContain(SECRET);
    expect(second).not.toContain(SECRET);
    expect(second.split("\n").at(-1)).not.toBe(first.split("\n").at(-1));
  });

  it("is not compressed, beside a plain one that is", async () => {
    @Controller()
    class Long {
      @Get("long")
      @Encrypted()
      long() {
        return { text: SECRET.repeat(1000) };
      }

      @Get("plain")
      plain() {
        return { text: "x".repeat(10_000) };
      }
    }
    const { adapter, call, wire } = await start(
      moduleWith({ controllers: [Long] }),
      { configure: (app) => app.use(compression()) },
    );
    const headers = { "accept-encoding": "gzip" };
    expect(await read(await call("/long", { headers }))).toEqual([
      200,
      true,
      { text: SECRET.repeat(1000) },
    ]);
    expect(wire[0].headers.get("content-encoding")).toBeNull();
    const plain = await adapter.fetch("/plain", { headers });
    expect(plain.headers.get("content-encoding")).toBe("gzip"); // control
  });
});

@Controller("files")
@Encrypted()
class FilesController {
  @Post("one")
  @UseInterceptors(FileInterceptor("photo", { limits: { fileSize: 1000 } }))
  one(
    @UploadedFile(
      new ParseFilePipeBuilder().addMaxSizeValidator({ maxSize: 500 }).build(),
    )
    photo: MemoryStorageFile,
    @Body() body: { note: string },
  ) {
    return {
      name: photo.originalFilename,
      text: photo.buffer.toString(),
      note: body.note,
    };
  }

  @Post("many")
  @UseInterceptors(FilesInterceptor("photos", 2))
  many(@UploadedFiles() photos: MemoryStorageFile[]) {
    return photos.map(({ size }) => size);
  }

  @Post("small")
  @Encrypted({ maxBytes: 600 })
  @UseInterceptors(FileInterceptor("photo"))
  small(@UploadedFile() photo: MemoryStorageFile) {
    return photo.size;
  }
}

/** A form with `files` of `size` bytes on `field`. */
function form(field: string, size: number, files = 1): RequestInit {
  const body = new FormData();
  body.set("note", SECRET);
  for (let i = 0; i < files; i++)
    body.append(
      field,
      new File([SECRET.padEnd(size, "x")], `${SECRET}-${i}.txt`),
    );
  return { method: "POST", body };
}

describe("an upload", () => {
  const Uploads = moduleWith({ controllers: [FilesController] });

  it("is parsed by the interceptors, its names and fields hidden on the way", async () => {
    const { call, wire } = await start(Uploads);
    expect(await read(await call("/files/one", form("photo", 100)))).toEqual([
      201,
      true,
      {
        name: `${SECRET}-0.txt`,
        text: SECRET.padEnd(100, "x"),
        note: SECRET,
      },
    ]);
    expect(
      await read(await call("/files/many", form("photos", 300_000, 2))),
    ).toEqual([201, true, [300_000, 300_000]]);
    for (const { seen } of wire) expect(await seen).not.toContain(SECRET);
  });

  it("over a limit of the interceptor or a pipe gets an encrypted refusal, and a plain one over maxBytes", async () => {
    const { call } = await start(Uploads);
    const outcome = async (path: string, init: RequestInit) => {
      const [status, encrypted, body] = await read(await call(path, init));
      return [status, encrypted, (body as { code?: string }).code];
    };
    expect({
      "the interceptor's size": await outcome(
        "/files/one",
        form("photo", 2000),
      ),
      "the pipe's size": await outcome("/files/one", form("photo", 700)),
      "the count": await outcome("/files/many", form("photos", 10, 3)),
      "the field": await outcome("/files/one", form("other", 10)),
      maxBytes: await outcome("/files/small", form("photo", 700)),
      "under maxBytes": await outcome("/files/small", form("photo", 20)),
    }).toEqual({
      "the interceptor's size": [413, true, "LIMIT_FILE_SIZE"],
      "the pipe's size": [400, true, undefined],
      "the count": [400, true, "LIMIT_UNEXPECTED_FILE"],
      "the field": [400, true, "LIMIT_UNEXPECTED_FILE"],
      maxBytes: [413, false, "TOO_LARGE"],
      "under maxBytes": [201, true, undefined],
    });
  });
});

describe("a header that would steer the reply", () => {
  it("is gone once the request is opened", async () => {
    @Controller()
    class Echo {
      @Get("seen")
      @Encrypted()
      seen(@Req() req: BunRequest) {
        return [
          "if-none-match",
          "range",
          "x-http-method-override",
          "x-kept",
          MESSAGE_HEADER,
        ].filter((name) => req.getHeader(name) !== null);
      }
    }
    const { call } = await start(moduleWith({ controllers: [Echo] }), {
      change: (request) => {
        const changed = new Request(request);
        for (const name of [
          "If-None-Match",
          "Range",
          "X-HTTP-Method-Override",
          "X-Kept",
        ])
          changed.headers.set(name, "*");
        return changed;
      },
    });
    expect(await read(await call("/seen"))).toEqual([200, true, ["x-kept"]]);
  });
});

describe("over a socket", () => {
  it("works the same, and a server that refused requests closes at once", async () => {
    const { app, adapter } = await start(Replies);
    await app.listen(0);
    const base = `http://127.0.0.1:${(app.getHttpServer() as { port: number }).port}`;
    const send = encryptedFetch(
      createEncryptor({ publicKeys: KEYS.publicKey }),
    );
    expect(await read(await send(`${base}/object`))).toEqual([
      200,
      true,
      { SECRET },
    ]);
    const events = await send(`${base}/events`);
    expect((await events.text()).match(/data: /g)).toHaveLength(3);
    for (let i = 0; i < 20; i++)
      expect((await fetch(`${base}/object`)).status).toBe(415);
    const started = performance.now();
    await app.close();
    // Not the 10 seconds a request still in flight would hold it.
    expect(performance.now() - started).toBeLessThan(5000);
    expect(adapter).toBeDefined();
  });

  it("has nothing more to say about a refused request, its timeout included", async () => {
    const { logger, events } = createTestLogger();
    const { adapter } = await start(Replies, {
      adapter: new BunHttpAdapter(20),
    });
    adapter.getInstance<BunRouter>().setLogger(logger);
    const answered: number[] = [];
    adapter.setOnResponseHook((_req, res) => {
      answered.push(res.statusCode);
    });
    const error = spyOn(adapter.logger, "error").mockImplementation(() => {});
    const refused = await adapter.fetch("/object");
    expect(refused.status).toBe(415);
    await Bun.sleep(60);
    expect(answered).toEqual([415]); // where refusals can be counted
    expect([...events, ...error.mock.calls]).toEqual([]);
    error.mockRestore();
  });
});

describe("what runs before the guard", () => {
  it("answers in plain text: a path without a route, and a client that expects more is told", async () => {
    const { call } = await start(Replies);
    expect((await call("/nowhere", json({}))).encrypted).toBe(false);
  });

  it("a plain success in place of an encrypted one is refused by the client", async () => {
    @Controller()
    class Forgotten {
      @Get("forgotten")
      forgotten() {
        return "plain";
      }
    }
    const { call } = await start(
      moduleWith(
        { controllers: [Forgotten] },
        EncryptionModule.forRoot({ keys: KEYS.privateKey }),
      ),
    );
    expect(await failureOf(call("/forgotten"))).toMatchObject({
      name: "PlaintextReplyError",
    });
  });
});
