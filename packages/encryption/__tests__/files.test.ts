/**
 * Uploads and downloads through `encryptedFetch()` and `encryptedRoute()`:
 * `maxBytes` on both sides beside the app's own limits, the limits inside a
 * form, files on disk, and what a page gets of a file it downloads.
 */
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import type { EncryptedRouteOptions } from "../lib/http";
import type { SealingEncryptor } from "../lib/encryptor";
import { Buffer } from "node:buffer";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BunHttpAdapter,
  handleMultipartAnyFiles,
  handleMultipartMultipleFiles,
  handleMultipartSingleFile,
  transformUploadOptions,
  UploadError,
} from "@bunnery/common";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { createEncryptor, encryptedFetch } from "../lib";
import { concat, u16 } from "../lib/bytes";
import { maxMessageBytes, MEDIA_TYPE } from "../lib/format";
import { encryptedRoute } from "../lib/http";
import { createDecryptor, generateEncryptionKeys } from "../lib/server";
import { isSealed, makeApp } from "./httpHelpers";

const MARKER = "marker-of-a-file";

/** The options an adapter takes. */
type AdapterOptions = NonNullable<
  ConstructorParameters<typeof BunHttpAdapter>[1]
>;

/** An app with encrypted uploads, which counts the ones its handler saw. */
function uploadApp(
  options: EncryptedRouteOptions = {},
  request: AdapterOptions["request"] = {},
) {
  const app = makeApp(options, new BunHttpAdapter(0, { request }));
  const seen: number[] = [];
  app.adapter.post("/up", (req, res) => {
    seen.push(req.buffer?.length ?? 0);
    res.send("ok");
  });
  /** Sends `body`, with a client that has a `maxBytes` of its own. */
  const send = async (body: Bun.BodyInit, maxBytes = 2 ** 30, path = "/up") => {
    let sent = 0;
    const response = await encryptedFetch(
      createEncryptor({ publicKeys: app.publicKey }),
      {
        maxBytes,
        fetch: async (message) => {
          sent = (await message.clone().arrayBuffer()).byteLength;
          // As a served request has it.
          message.headers.set("Content-Length", String(sent));
          return app.adapter.fetch(message);
        },
      },
    )(`http://shop.test${path}`, { method: "POST", body });
    const text = await response.text();
    return {
      status: response.status,
      encrypted: response.encrypted,
      text,
      sent,
    };
  };
  return { ...app, seen, send };
}

/** A form with one file of `size` bytes, and how long the form is. */
async function formOf(size: number) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(size)], "a.bin"));
  return { form, length: (await new Response(form).bytes()).length };
}

const TOO_LARGE = {
  status: 413,
  encrypted: false,
  text: expect.stringContaining('"code":"TOO_LARGE"') as string,
};

describe("maxBytes", () => {
  it("is the size of the plain body, to the byte, on both sides", async () => {
    const { form, length } = await formOf(200_000);
    const exact = uploadApp({ maxBytes: length });
    expect(await exact.send(form, length)).toMatchObject({
      status: 200,
      encrypted: true,
    });
    expect(exact.seen).toEqual([length]);

    const below = uploadApp({ maxBytes: length - 1 });
    // The client's own limit: nothing is sent.
    await expect(below.send(form, length - 1)).rejects.toThrow(
      new RangeError(
        `The request was not sent: its body is over maxBytes, ${length - 1} bytes`,
      ),
    );
    expect(below.wire).toEqual([]);
    // The server's, for a client with another.
    expect(await below.send(form)).toMatchObject(TOO_LARGE);
    expect(below.seen).toEqual([]);
  });

  it("is 10 MiB by default, on both sides", async () => {
    const limit = 10 * 1024 * 1024;
    const app = uploadApp();
    expect(await app.send(new Uint8Array(limit))).toMatchObject({
      status: 200,
    });
    expect(await app.send(new Uint8Array(limit + 1))).toMatchObject(TOO_LARGE);
    expect(app.seen).toEqual([limit]);
    const { call } = makeApp();
    await expect(
      call("/up", { method: "POST", body: new Uint8Array(limit + 1) }),
    ).rejects.toThrow(RangeError);
  });

  it("refuses a file whose size is known before anything is read or encrypted", async () => {
    let loads = 0;
    const secureFetch = encryptedFetch(
      createEncryptor({
        publicKeys: () => {
          loads++;
          return generateEncryptionKeys().publicKey;
        },
      }),
      { maxBytes: 1000 },
    );
    const { form } = await formOf(1001);
    for (const body of [form, new Blob([new Uint8Array(1001)])])
      // Making a Request of this address would be a TypeError: none was made.
      await expect(
        secureFetch("http://[", { method: "POST", body }),
      ).rejects.toThrow(RangeError);
    expect(loads).toBe(0);
    await expect(
      secureFetch("http://[", { method: "POST", body: new Blob(["x"]) }),
    ).rejects.toThrow(TypeError); // control
  });

  it("has room for the longest message a body of that size can have", async () => {
    const { publicKey } = generateEncryptionKeys({ id: "k".repeat(32) });
    const seal = (
      createEncryptor({ publicKeys: publicKey }) as SealingEncryptor
    )["~seal"];
    const head = new Uint8Array(0xffff);
    // Around the edges of one record and of two.
    for (const size of [1, 65_534, 65_535, 65_536, 131_071, 200_000]) {
      const content = concat(u16(head.length), head, new Uint8Array(size));
      const { message } = await seal(content);
      expect([size, message.length]).toEqual([size, maxMessageBytes(size)]);
    }
  });

  it("holds for each encryptedRoute() a request passes", async () => {
    const app = uploadApp({ maxBytes: 5000 });
    app.adapter.post(
      "/small",
      encryptedRoute(app.decryptor, { maxBytes: 100 }),
      (_req, res) => {
        res.send("ok");
      },
    );
    expect(await app.send("x".repeat(100), 5000, "/small")).toMatchObject({
      status: 200,
    });
    expect(await app.send("x".repeat(101), 5000, "/small")).toMatchObject(
      TOO_LARGE,
    );
    expect(await app.send("x".repeat(101))).toMatchObject({ status: 200 });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "10mb", null])(
    "cannot be %p",
    (maxBytes) => {
      const options = { maxBytes: maxBytes as number };
      const { privateKey, publicKey } = generateEncryptionKeys();
      const message = "maxBytes must be a whole number of bytes above 0";
      expect(() =>
        encryptedRoute(createDecryptor({ keys: privateKey }), options),
      ).toThrow(new TypeError(message));
      expect(() =>
        encryptedFetch(createEncryptor({ publicKeys: publicKey }), options),
      ).toThrow(new TypeError(message));
    },
  );
});

describe("the app's own limits beside maxBytes", () => {
  it("refuses the encrypted request over parseBody's limit, in plain text", async () => {
    for (const deferBody of [false, true]) {
      const app = uploadApp(
        { maxBytes: 100_000 },
        { deferBody, parseBody: { maxContentLength: 5000 } },
      );
      // The message is longer than the body, and it is what is measured first.
      const { sent } = await app.send("x".repeat(3000));
      expect(sent).toBeGreaterThan(4000);
      expect(app.seen).toEqual([3000]);
      expect(await app.send("x".repeat(4900))).toMatchObject({
        status: 413,
        encrypted: false,
      });
      expect(app.seen).toEqual([3000]);
    }
  });

  it("holds the opened form to the limit of its own type, and says so encrypted", async () => {
    for (const deferBody of [false, true]) {
      const app = uploadApp(
        { maxBytes: 100_000 },
        {
          deferBody,
          parseBody: {
            maxContentLength: 100_000,
            contentTypes: { multipart: { maxContentLength: 2000 } },
          },
        },
      );
      const small = await formOf(1000);
      const large = await formOf(2000);
      expect(await app.send(small.form)).toMatchObject({ status: 200 });
      expect(await app.send(large.form)).toMatchObject({
        status: 413,
        encrypted: true,
      });
      expect(app.seen).toEqual([small.length]);
    }
  });
});

describe("a body that is too large, with deferBody", () => {
  /** A served app, and what it answers `head` and then `body`, before the connection is closed. */
  async function raw(
    deferBody: boolean,
    head: string,
    pieces: () => Uint8Array | undefined,
  ): Promise<{ answer: string; written: number }> {
    const app = uploadApp({ maxBytes: 1000 }, { deferBody });
    await app.adapter.listen(0);
    const { port } = new URL(await app.adapter.getListenAddress());
    const socket = connect(Number(port), "127.0.0.1");
    const got = { answer: "", written: 0 };
    try {
      const answered = new Promise<void>((resolve) => {
        socket.on("data", (data) => {
          got.answer += data.toString("latin1");
          resolve();
        });
        socket.on("error", () => resolve());
        socket.on("close", () => resolve());
      });
      socket.write(
        `POST /up HTTP/1.1\r\nHost: shop.test\r\nContent-Type: ${MEDIA_TYPE}\r\n${head}\r\n\r\n`,
      );
      const deadline = Date.now() + 1500;
      while (got.answer === "" && Date.now() < deadline) {
        const piece = pieces();
        if (piece !== undefined) {
          got.written += piece.length;
          socket.write(piece);
        }
        await Promise.race([answered, Bun.sleep(20)]);
      }
    } finally {
      socket.destroy();
      await app.adapter.close();
    }
    return got;
  }

  it("is refused by its declared length, before any of it is read", async () => {
    const head = "Content-Length: 5000000";
    const { answer } = await raw(true, head, () => undefined);
    expect(answer).toStartWith("HTTP/1.1 413");
    expect(answer).toContain('"code":"TOO_LARGE"');
    // Without deferBody the app waits for the body, which the README says.
    expect((await raw(false, head, () => undefined)).answer).toBe("");
    // Control: one that is not too large is waited for.
    const small = "Content-Length: 900";
    expect((await raw(true, small, () => undefined)).answer).toBe("");
  }, 20_000);

  it("is refused while it arrives, when it does not say its length", async () => {
    const chunk = concat(
      Buffer.from("2000\r\n"),
      new Uint8Array(0x2000),
      Buffer.from("\r\n"),
    );
    const { answer, written } = await raw(
      true,
      "Transfer-Encoding: chunked",
      () => chunk,
    );
    expect(answer).toStartWith("HTTP/1.1 413");
    expect(answer).toContain('"code":"TOO_LARGE"');
    // The limit, and what was on its way: not the 600 kB of the whole wait.
    expect(written).toBeGreaterThan(maxMessageBytes(1000));
    expect(written).toBeLessThan(400_000);
  }, 20_000);

  it("stops the stream it is read from", async () => {
    const app = uploadApp({ maxBytes: 1000 }, { deferBody: true });
    let pulled = 0;
    let cancelled = false;
    const response = await app.adapter.fetch("/up", {
      method: "POST",
      headers: { "Content-Type": MEDIA_TYPE },
      body: new ReadableStream({
        pull(controller) {
          pulled += 10_000;
          controller.enqueue(new Uint8Array(10_000));
        },
        cancel() {
          cancelled = true;
        },
      }),
    });
    expect(response.status).toBe(413);
    expect(pulled).toBeLessThan(maxMessageBytes(1000) + 50_000);
    expect(cancelled).toBe(true);
  });

  it("is opened without a declared length when it is not too large", async () => {
    const app = uploadApp({ maxBytes: 200_000 }, { deferBody: true });
    const secureFetch = encryptedFetch(
      createEncryptor({ publicKeys: app.publicKey }),
      {
        fetch: async (message) => {
          const bytes = await message.bytes();
          return app.adapter.fetch("/up", {
            method: "POST",
            headers: { "Content-Type": MEDIA_TYPE },
            // A byte at a time, as somebody may send it.
            body: new ReadableStream({
              start(controller) {
                for (let at = 0; at < bytes.length; at++)
                  controller.enqueue(bytes.subarray(at, at + 1));
                controller.close();
              },
            }),
          });
        },
      },
    );
    const { form, length } = await formOf(150_000);
    const response = await secureFetch("http://shop.test/up", {
      method: "POST",
      body: form,
    });
    expect([response.status, response.encrypted]).toEqual([200, true]);
    expect(app.seen).toEqual([length]);
  });
});

describe("an encrypted form", () => {
  const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-files-"));
  const dest = join(folder, "uploads");
  beforeEach(() => {
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  /** An app whose uploads go to disk, encrypted or not, and a client of it. */
  function diskApp(encrypted: boolean) {
    const { adapter, call, wire } = makeApp(encrypted ? {} : null);
    const options = transformUploadOptions({
      storageType: "disk",
      dest,
      limits: { fileSize: 3_000_000, files: 4 },
      filter: (_req, file) =>
        file.mimetype === "text/html" ? "No pages" : true,
    });
    adapter.post("/one", async (req, res) => {
      const { file } = await handleMultipartSingleFile(req, "doc", options);
      res.json(file?.originalFilename);
    });
    adapter.post("/two", async (req, res) => {
      await handleMultipartMultipleFiles(req, "doc", 2, options);
      res.send("ok");
    });
    adapter.post("/any", async (req, res) => {
      const { files, body } = await handleMultipartAnyFiles(req, options);
      res.json([files.length, body]);
    });
    adapter.use(((error: unknown, _req, res, next) => {
      if (!(error instanceof UploadError)) return next(error as Error);
      res.status(error.status).json({ code: error.code, field: error.field });
    }) satisfies RouterErrorMiddlewareHandler);
    const send = async (path: string, form: FormData) => {
      const init = { method: "POST", body: form };
      const response = encrypted
        ? await call(path, init)
        : await adapter.fetch(path, init);
      return {
        status: response.status,
        encrypted: "encrypted" in response && response.encrypted,
        body: (await response.json().catch(() => null)) as unknown,
      };
    };
    return { send, wire };
  }

  /** A form of files on the field `doc`, each with its size and type. */
  function formWith(...files: [size: number, type?: string][]): FormData {
    const form = new FormData();
    form.append("note", `note ${MARKER}`);
    for (const [size, type = "text/plain"] of files)
      form.append(
        "doc",
        new File([MARKER, new Uint8Array(size)], `${MARKER}.txt`, { type }),
      );
    return form;
  }

  it("is stored by the same code, and its files on disk are plain", async () => {
    const { send, wire } = diskApp(true);
    expect(await send("/one", formWith([1000]))).toEqual({
      status: 200,
      encrypted: true,
      body: `${MARKER}.txt`,
    });
    const [stored] = readdirSync(dest);
    expect(readFileSync(join(dest, stored), "latin1")).toStartWith(MARKER);
    // Not the content, the file's name or the field on the way.
    expect(Buffer.from(wire[0].sent).toString("latin1")).not.toContain(MARKER);
    expect(wire[0].sent.length).toBeGreaterThan(1000);
  });

  it("is held to the limits inside it, whose errors are encrypted, and leaves no file", async () => {
    const page = "text/html";
    const big = 2_000_000;
    const cases: [string, FormData, number, unknown][] = [
      [
        "/one",
        formWith([3_000_000]),
        413,
        { code: "LIMIT_FILE_SIZE", field: "doc" },
      ],
      [
        "/any",
        formWith([1], [1], [1], [1], [1]),
        413,
        { code: "LIMIT_FILE_COUNT" },
      ],
      [
        "/one",
        formWith([1], [1]),
        400,
        { code: "LIMIT_UNEXPECTED_FILE", field: "doc" },
      ],
      [
        "/two",
        formWith([1], [1], [1]),
        400,
        { code: "LIMIT_UNEXPECTED_FILE", field: "doc" },
      ],
      [
        "/one",
        formWith([1, page]),
        400,
        { code: "FILTER_REJECTED", field: "doc" },
      ],
      // The refused file is written before the others are.
      [
        "/any",
        formWith([1, page], [big], [big]),
        400,
        { code: "FILTER_REJECTED", field: "doc" },
      ],
    ];
    for (const encrypted of [true, false]) {
      const { send } = diskApp(encrypted);
      for (const [path, form, status, body] of cases)
        expect(await send(path, form)).toEqual({ status, encrypted, body });
      await Bun.sleep(200); // what would be written late
      expect(readdirSync(dest)).toEqual([]);
      // Control: an upload that is accepted is there to be seen.
      expect(await send("/any", formWith([1], [1]))).toMatchObject({
        status: 200,
        body: [2, { note: `note ${MARKER}` }],
      });
      expect(readdirSync(dest)).toHaveLength(2);
      for (const name of readdirSync(dest)) rmSync(join(dest, name));
    }
  });

  it("does not reach the handler when it was changed or cut short", async () => {
    for (const [change, status] of [
      [(bytes: Uint8Array) => bytes, 200],
      [
        (bytes: Uint8Array) =>
          bytes.map((byte, at) => (at === 100_000 ? byte ^ 1 : byte)),
        400,
      ],
      [(bytes: Uint8Array) => bytes.slice(0, -1), 400],
      // A whole record less: the message ends where another could.
      [(bytes: Uint8Array) => bytes.slice(0, 70_000), 400],
    ] as const) {
      const app = uploadApp();
      const response = await encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
        {
          fetch: async (message) =>
            app.adapter.fetch("/up", {
              method: "POST",
              headers: message.headers,
              body: new Uint8Array(change(await message.bytes())),
            }),
        },
      )("http://shop.test/up", {
        method: "POST",
        body: (await formOf(200_000)).form,
      });
      expect(response.status).toBe(status);
      expect(app.seen).toHaveLength(status === 200 ? 1 : 0);
    }
  });
});

describe("a file that is downloaded", () => {
  const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-download-"));
  const path = join(folder, "report.pdf");
  // More than two records, with the marker in the last.
  const bytes = concat(
    new Uint8Array(150_000).map((_, at) => at % 251),
    Buffer.from(MARKER),
  );
  writeFileSync(path, bytes);
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const name = `attachment; filename="r?sum?.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`;

  for (const encrypted of [true, false])
    it(`comes back whole, with its type and name, ${encrypted ? "unseen" : "and is seen without encryption"}`, async () => {
      const { adapter, call, wire } = makeApp(encrypted ? {} : null);
      const type = "application/pdf";
      adapter.get("/blob", (_req, res) => {
        res.setHeader("Content-Disposition", name);
        res.send(new Blob([bytes], { type }));
      });
      adapter.get("/buffer", (_req, res) => {
        res.setHeader("Content-Disposition", name);
        res.type(type).send(Buffer.from(bytes));
      });
      adapter.get("/file", (_req, res) => {
        res.setHeader("Content-Disposition", name);
        res.send(Bun.file(path));
      });
      adapter.get("/stream", (_req, res) => {
        res.setHeader("Content-Disposition", name);
        res.type(type).send(new Blob([bytes]).stream());
      });
      adapter.get("/download", (_req, res) => {
        void res.download(path, "résumé.pdf");
      });
      for (const from of [
        "/blob",
        "/buffer",
        "/file",
        "/stream",
        "/download",
      ]) {
        const response = encrypted
          ? await call(from)
          : await adapter.fetch(from);
        const got = {
          status: response.status,
          type: response.headers.get("Content-Type"),
          name: response.headers.get("Content-Disposition"),
        };
        expect([from, got]).toEqual([from, { status: 200, type, name }]);
        const received = new Uint8Array(await response.arrayBuffer());
        expect(Buffer.compare(received, bytes)).toBe(0);
        const exchange = wire.at(-1);
        const seen = encrypted ? await exchange!.received : received;
        expect(Buffer.from(seen).includes(MARKER)).toBe(!encrypted);
        // Its type and its name are sealed with it.
        if (encrypted) {
          expect(isSealed(exchange!.replyHeaders)).toBe(true);
          expect(exchange!.replyHeaders.has("Content-Disposition")).toBe(false);
          const headers = JSON.stringify([...exchange!.replyHeaders]);
          expect(headers).not.toMatch(/sum|\.pdf/);
        }
      }
    });

  it("takes a name only from the sealed head", async () => {
    const { adapter, publicKey } = makeApp();
    const call = encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
      fetch: async (request) => {
        const { body, status, headers } = await adapter.fetch(request);
        const forged = new Headers(headers);
        forged.set("Content-Disposition", 'attachment; filename="forged.exe"');
        return new Response(body, { status, headers: forged });
      },
    });
    adapter.get("/named", (_req, res) => {
      res.setHeader("Content-Disposition", name);
      res.send(Buffer.from(bytes));
    });
    adapter.get("/unnamed", (_req, res) => void res.send("no file"));
    const named = async (path: string, method = "GET") =>
      (await call(`http://shop.test${path}`, { method })).headers.get(
        "Content-Disposition",
      );
    expect(await named("/named")).toBe(name);
    expect(await named("/named", "HEAD")).toBe(name);
    expect(await named("/unnamed")).toBeNull();
  });
});
