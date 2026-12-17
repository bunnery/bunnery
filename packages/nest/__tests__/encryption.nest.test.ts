/**
 * `@Encrypted()` on a real Nest application: the request is opened for pipes,
 * interceptors and the handler, every answer after that is encrypted, and what
 * is refused is refused in plain text with its `code`, in the order Nest runs
 * guards. The client is the real `encryptedFetch()`.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type {
  ArgumentsHost,
  CallHandler,
  CanActivate,
  ExceptionFilter,
  ExecutionContext,
  NestInterceptor,
  RawBodyRequest,
} from "@nestjs/common";
import { memoryReplayStore } from "@bunnery/encryption/http";
import {
  Body,
  Catch,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Injectable,
  Param,
  Post,
  Query,
  Req,
  Scope,
  UseFilters,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from "@nestjs/common";
import { APP_FILTER, APP_GUARD, REQUEST } from "@nestjs/core";
import { IsString, MinLength } from "class-validator";
import { afterEach, describe, expect, it } from "bun:test";
import { map } from "rxjs";
import { z } from "zod";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { Validate, ValidBody } from "../lib/validate";
import {
  closeAll,
  json,
  KEYS,
  MEDIA_TYPE,
  MESSAGE_HEADER,
  moduleWith,
  read,
  refusalOf,
  start,
} from "./encryptionFixtures";
import "reflect-metadata";

afterEach(closeAll);

const SECRET = "4242-4242-4242";

class PaymentDto {
  @IsString()
  @MinLength(8)
  card!: string;
}

/** Refuses a request without a `let-me-in` header, and records what it could read. */
@Injectable()
class SignedIn implements CanActivate {
  /** The content type and the body each request had when it got here. */
  static seen: [type: string | null, card: unknown][] = [];

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<BunRequest>();
    const { card } = new Object(req.body) as { card?: unknown };
    SignedIn.seen.push([req.getHeader("content-type"), card]);
    return req.getHeader("let-me-in") !== null;
  }
}

/** Answers every exception in a form of its own, and records them. */
@Catch()
class OwnFilter implements ExceptionFilter {
  /** The exceptions it was given. */
  static caught: unknown[] = [];

  catch(exception: unknown, host: ArgumentsHost): void {
    OwnFilter.caught.push(exception);
    host
      .switchToHttp()
      .getResponse<BunResponse>()
      .status(exception instanceof HttpException ? exception.getStatus() : 503)
      .json({ own: (exception as Error).message });
  }
}

/** Wraps what the handler answers. */
@Injectable()
class Wraps implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((data: unknown) => ({ data })));
  }
}

@Controller("payments")
class PaymentsController {
  @Post()
  @Encrypted()
  pay(@Body(new ValidationPipe({ transform: true })) body: PaymentDto) {
    return { card: body.card, dto: body instanceof PaymentDto };
  }

  @Post("schema")
  @Encrypted()
  @Validate({ body: z.object({ card: z.string().min(8) }) })
  schema(@ValidBody() body: { card: string }) {
    return body;
  }

  @Get(":id")
  @Encrypted()
  one(@Param("id") id: string, @Query("full") full?: string) {
    return { id, full };
  }

  @Post("wrapped")
  @HttpCode(202)
  @UseInterceptors(Wraps)
  @Encrypted()
  wrapped(@Body() body: PaymentDto) {
    return body;
  }

  @Post("conflict")
  @Encrypted()
  conflict(@Body() body: PaymentDto) {
    throw new ConflictException({ message: "paid already", card: body.card });
  }

  @Post("fails")
  @Encrypted()
  fails(@Body() body: PaymentDto) {
    throw new Error(`the database is down for ${body.card}`);
  }

  @Post("filtered")
  @UseFilters(OwnFilter)
  @Encrypted()
  filtered(@Body(new ValidationPipe({ transform: true })) body: PaymentDto) {
    throw new Error(`half way with ${body.card}`);
  }

  @Post("open")
  open(@Body() body: unknown) {
    return { open: body };
  }
}

describe("a request", () => {
  it("is opened for the pipes and the handler, and its reply encrypted", async () => {
    const { call, wire } = await start(
      moduleWith({ controllers: [PaymentsController] }),
    );
    const card = { card: SECRET };
    expect(await read(await call("/payments", json(card)))).toEqual([
      201,
      true,
      { card: SECRET, dto: true },
    ]);
    expect(await read(await call("/payments/schema", json(card)))).toEqual([
      201,
      true,
      card,
    ]);
    // An interceptor sees and maps the plain result.
    expect(await read(await call("/payments/wrapped", json(card)))).toEqual([
      202,
      true,
      { data: card },
    ]);
    expect(await read(await call("/payments/7?full=yes"))).toEqual([
      200,
      true,
      { id: "7", full: "yes" },
    ]);
    for (const { headers, seen } of wire) {
      expect(headers.get("content-type")).toBe(MEDIA_TYPE);
      expect(await seen).not.toContain(SECRET);
    }
    expect(wire).toHaveLength(4);
  });

  it("is validated once opened, and what a pipe, a handler or a filter refuses it with is encrypted", async () => {
    const { call, wire } = await start(
      moduleWith({ controllers: [PaymentsController] }),
    );
    const short = json({ card: "4242" });
    expect(await read(await call("/payments", short))).toEqual([
      400,
      true,
      {
        message: ["card must be longer than or equal to 8 characters"],
        error: "Bad Request",
        statusCode: 400,
      },
    ]);
    const [status, encrypted] = await read(
      await call("/payments/schema", short),
    );
    expect([status, encrypted]).toEqual([400, true]);
    const card = json({ card: SECRET });
    expect(await read(await call("/payments/conflict", card))).toEqual([
      409,
      true,
      { message: "paid already", card: SECRET },
    ]);
    // Nest's own answer to an error nobody handled.
    expect(await read(await call("/payments/fails", card))).toEqual([
      500,
      true,
      { statusCode: 500, message: "Internal server error" },
    ]);
    OwnFilter.caught = [];
    expect(await read(await call("/payments/filtered", card))).toEqual([
      503,
      true,
      { own: `half way with ${SECRET}` },
    ]);
    expect((await read(await call("/payments/filtered", short)))[0]).toBe(400);
    expect(OwnFilter.caught).toHaveLength(2);
    for (const { headers, seen } of wire) {
      expect(headers.get("content-type")).toBe(MEDIA_TYPE);
      expect(await seen).not.toContain(SECRET);
    }
  });

  it("whose opened body does not parse gets an encrypted 400 that does not quote it", async () => {
    const { call } = await start(
      moduleWith({ controllers: [PaymentsController] }),
    );
    const response = await call("/payments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: `{"card": ${SECRET}`,
    });
    const [status, encrypted, body] = await read(response);
    expect([status, encrypted]).toEqual([400, true]);
    expect(JSON.stringify(body)).not.toContain(SECRET.slice(0, 4));
  });

  it("without @Encrypted() stays an ordinary one (control)", async () => {
    const { adapter } = await start(
      moduleWith({ controllers: [PaymentsController] }),
    );
    const response = await adapter.fetch(
      "/payments/open",
      json({ card: SECRET }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ open: { card: SECRET } });
  });

  it("has its plain bytes on rawBody", async () => {
    @Controller()
    class RawController {
      @Post("raw")
      @Encrypted()
      raw(@Req() req: RawBodyRequest<BunRequest>) {
        return { raw: req.rawBody?.toString() };
      }
    }
    const { call } = await start(moduleWith({ controllers: [RawController] }), {
      create: { rawBody: true },
    });
    expect(await read(await call("/raw", json({ card: SECRET })))).toEqual([
      201,
      true,
      { raw: JSON.stringify({ card: SECRET }) },
    ]);
  });
});

describe("a refused request", () => {
  it("gets a plain answer with the code, for each reason, and runs nothing", async () => {
    let ran = 0;
    @Controller()
    class Counting {
      @Post("count")
      @Encrypted({ maxBytes: 1000 })
      count() {
        return { ran: ++ran };
      }
    }
    let change = (request: Request): Request | Promise<Request> => request;
    const { adapter, call, wire } = await start(
      moduleWith(
        { controllers: [Counting] },
        EncryptionModule.forRoot({
          keys: KEYS.privateKey,
          replay: { store: memoryReplayStore() },
        }),
      ),
      { change: (request) => change(request) },
    );
    const send = (path: string, body: unknown = {}) => call(path, json(body));
    expect(await refusalOf(await send("/count"))).toBe(201);
    // The same bytes again.
    const copy = wire[0].request;
    const again = await adapter.fetch(copy);
    expect(again.status).toBe(409);
    expect(again.headers.get("content-type")).toBe(
      "application/problem+json; charset=utf-8",
    );
    expect(again.headers.get("cache-control")).toBe("no-store");
    expect(await again.json()).toEqual({
      type: "urn:bunnery-encryption:error:REPLAYED",
      title: "Conflict",
      status: 409,
      code: "REPLAYED",
      detail: "The request was already received",
    });

    const plain = await adapter.fetch("/count", json({}));
    expect([
      plain.status,
      ((await plain.json()) as { code: string }).code,
    ]).toEqual([415, "ENCRYPTION_REQUIRED"]);

    change = (request) => new Request(`${request.url}?added=1`, request);
    expect(await refusalOf(await send("/count"))).toBe("400 WRONG_ROUTE");

    change = async (request) => {
      const bytes = new Uint8Array(await request.arrayBuffer());
      bytes[bytes.length - 1] ^= 1;
      return new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: bytes,
      });
    };
    expect(await refusalOf(await send("/count"))).toBe("400 DECRYPTION_FAILED");

    change = (request) => request;
    expect(await refusalOf(await send("/count", "x".repeat(1001)))).toBe(
      "413 TOO_LARGE",
    );
    expect(ran).toBe(1);
  });

  it("is answered at once: no exception filter sees it, a global one included", async () => {
    OwnFilter.caught = [];
    const { adapter } = await start(
      moduleWith({
        controllers: [PaymentsController],
        providers: [{ provide: APP_FILTER, useClass: OwnFilter }],
      }),
    );
    const refused = await adapter.fetch("/payments", json({ card: SECRET }));
    expect(refused.status).toBe(415);
    expect(await refused.json()).toMatchObject({ code: "ENCRYPTION_REQUIRED" });
    expect(OwnFilter.caught).toEqual([]);
    // Control: the filter is there.
    const missing = await adapter.fetch("/nowhere");
    expect(await missing.json()).toEqual({ own: "Cannot GET /nowhere" });
    expect(OwnFilter.caught).toHaveLength(1);
  });

  it("says UNKNOWN_KEY in a form the client reads: it loads the key again and sends once more", async () => {
    const { generateEncryptionKeys } =
      await import("@bunnery/encryption/server");
    const { createEncryptor, encryptedFetch } =
      await import("@bunnery/encryption");
    const old = generateEncryptionKeys({ id: "old" });
    const { adapter } = await start(
      moduleWith({
        controllers: [PaymentsController],
        providers: [{ provide: APP_FILTER, useClass: OwnFilter }],
      }),
    );
    const keys = [old.publicKey, KEYS.publicKey];
    const statuses: number[] = [];
    const send = encryptedFetch(
      createEncryptor({ publicKeys: async () => keys.shift()! }),
      {
        fetch: async (request) => {
          const response = await adapter.fetch(request);
          statuses.push(response.status);
          return response;
        },
      },
    );
    const response = await send(
      "http://shop.test/payments",
      json({ card: SECRET }),
    );
    expect([response.status, response.encrypted]).toEqual([201, true]);
    expect(statuses).toEqual([422, 201]);
  });

  it("is an ordinary 500 when the keys cannot be loaded", async () => {
    const { call } = await start(
      moduleWith(
        { controllers: [PaymentsController] },
        EncryptionModule.forRoot({
          keys: async () => {
            throw new Error("the vault is down");
          },
        }),
      ),
    );
    expect(await read(await call("/payments", json({})))).toEqual([
      500,
      false,
      { statusCode: 500, message: "Internal server error" },
    ]);
  });
});

describe("the order of guards", () => {
  const CARD = json({ card: SECRET });
  const signedIn = { ...CARD, headers: { ...CARD.headers, "let-me-in": "1" } };

  /** Where `SignedIn` is, and what a caller who is not signed in gets. */
  const places: [
    name: string,
    controller: new () => object,
    global: boolean,
    refusedEncrypted: boolean,
  ][] = [];

  @Controller()
  class Global {
    @Post("pay")
    @Encrypted()
    pay(@Body() body: unknown) {
      return body;
    }
  }
  places.push(["global", Global, true, false]);

  @Controller()
  @UseGuards(SignedIn)
  class OnController {
    @Post("pay")
    @Encrypted()
    pay(@Body() body: unknown) {
      return body;
    }
  }
  places.push(["on the controller", OnController, false, false]);

  @Controller()
  class Below {
    @Post("pay")
    @Encrypted()
    @UseGuards(SignedIn)
    pay(@Body() body: unknown) {
      return body;
    }
  }
  places.push(["below @Encrypted()", Below, false, false]);

  @Encrypted()
  @UseGuards(SignedIn)
  @Controller()
  class BelowOnController {
    @Post("pay")
    pay(@Body() body: unknown) {
      return body;
    }
  }
  places.push([
    "below @Encrypted() on the controller",
    BelowOnController,
    false,
    false,
  ]);

  @Controller()
  class Above {
    @Post("pay")
    @UseGuards(SignedIn)
    @Encrypted()
    pay(@Body() body: unknown) {
      return body;
    }
  }
  places.push(["above @Encrypted()", Above, false, true]);

  it.each(places)(
    "%s: the guard runs where it stands",
    async (_name, controller, isGlobal, refusedEncrypted) => {
      SignedIn.seen = [];
      const { call, decryptor } = await start(
        moduleWith({
          controllers: [controller],
          providers: isGlobal
            ? [{ provide: APP_GUARD, useClass: SignedIn }]
            : [],
        }),
      );
      const refused = await call("/pay", CARD);
      expect([refused.status, refused.encrypted]).toEqual([
        403,
        refusedEncrypted,
      ]);
      // Nothing was decrypted for a caller it turned away first.
      expect(decryptor.stats()[0]?.opened).toBe(refusedEncrypted ? 1 : 0);
      expect(await read(await call("/pay", signedIn))).toEqual([
        201,
        true,
        { card: SECRET },
      ]);
      const atGuard: [string, unknown] = refusedEncrypted
        ? ["application/json", SECRET]
        : [MEDIA_TYPE, undefined];
      expect(SignedIn.seen).toEqual([atGuard, atGuard]);
    },
  );
});

describe("@Encrypted() on a controller", () => {
  @Controller("notes")
  @Encrypted({ maxBytes: 100, required: false })
  class NotesController {
    @Post()
    add(@Body() body: unknown) {
      return body;
    }

    @Post("strict")
    @Encrypted({ required: true })
    strict(@Body() body: unknown) {
      return body;
    }

    @Post("large")
    @Encrypted({ maxBytes: 10_000 })
    large(@Body() body: unknown) {
      return body;
    }

    @Post("unset")
    @Encrypted({ maxBytes: undefined })
    unset(@Body() body: unknown) {
      return body;
    }
  }

  it("covers its methods, whose own options win one by one", async () => {
    const { adapter, call } = await start(
      moduleWith({ controllers: [NotesController] }),
    );
    const long = json({ text: "x".repeat(200) });
    const results: Record<string, unknown> = {};
    for (const path of ["", "/strict", "/large", "/unset"])
      results[path] = [
        await refusalOf(await call(`/notes${path}`, json({}))),
        await refusalOf(await call(`/notes${path}`, long)),
        (await adapter.fetch(`/notes${path}`, json({}))).status,
      ];
    expect(results).toEqual({
      "": [201, "413 TOO_LARGE", 201],
      "/strict": [201, "413 TOO_LARGE", 415],
      "/large": [201, 201, 201],
      "/unset": [201, "413 TOO_LARGE", 201],
    });
  });

  it("claims a request's id once, though both guards run", async () => {
    const claimed: string[] = [];
    const store = memoryReplayStore();
    @Controller()
    @Encrypted()
    class Twice {
      @Post("twice")
      @Encrypted({ maxBytes: 100 })
      twice() {
        return "once";
      }

      @Post("free")
      @Encrypted({ replay: false })
      free() {
        return "again";
      }
    }
    const { adapter, call, wire } = await start(
      moduleWith(
        { controllers: [Twice] },
        EncryptionModule.forRoot({
          keys: KEYS.privateKey,
          replay: {
            store: {
              claim: (id, ttl) => {
                claimed.push(id);
                return store.claim(id, ttl);
              },
            },
          },
        }),
      ),
    );
    expect((await call("/twice", json({}))).status).toBe(201);
    expect(claimed).toHaveLength(1);
    expect((await adapter.fetch(wire[0].request)).status).toBe(409);
    // `replay: false` turns off what the module set.
    expect((await call("/free", json({}))).status).toBe(201);
    expect((await adapter.fetch(wire[1].request)).status).toBe(201);
    expect(claimed).toHaveLength(2);
  });

  it("covers inherited routes, each controller with its own options", async () => {
    class Base {
      @Post("in")
      add(@Body() body: unknown) {
        return body;
      }
    }
    @Controller("small")
    @Encrypted({ maxBytes: 50 })
    class Small extends Base {}
    @Controller("big")
    @Encrypted()
    class Big extends Base {}
    const { call } = await start(moduleWith({ controllers: [Small, Big] }));
    const long = json({ text: "x".repeat(200) });
    expect(await refusalOf(await call("/small/in", long))).toBe(
      "413 TOO_LARGE",
    );
    expect(await refusalOf(await call("/big/in", long))).toBe(201);
  });
});

describe("a plain request, while they are still accepted", () => {
  it("is answered in plain text, and an encrypted one encrypted", async () => {
    const { adapter, call } = await start(
      moduleWith(
        { controllers: [PaymentsController] },
        EncryptionModule.forRoot({ keys: KEYS.privateKey, required: false }),
      ),
    );
    const plain = await adapter.fetch("/payments", json({ card: SECRET }));
    expect(plain.status).toBe(201);
    expect(plain.headers.get("vary")?.toLowerCase()).toContain(MESSAGE_HEADER);
    expect(await plain.json()).toEqual({ card: SECRET, dto: true });
    expect(
      (await read(await call("/payments", json({ card: SECRET })))).slice(0, 2),
    ).toEqual([201, true]);
  });
});

describe("a request-scoped controller", () => {
  it("gets the opened request, in its providers too", async () => {
    @Injectable({ scope: Scope.REQUEST })
    class Card {
      /** What the constructor can read: Nest makes the provider before it runs the guards. */
      readonly early: string | null;

      constructor(@Inject(REQUEST) private readonly req: BunRequest) {
        this.early = req.getHeader("content-type");
      }

      /** The card of this request. */
      get number(): unknown {
        return (this.req.body as { card?: unknown }).card;
      }
    }
    @Controller()
    class Scoped {
      constructor(@Inject(Card) private readonly card: Card) {}

      @Post("scoped")
      @Encrypted()
      scoped() {
        return { card: this.card.number, early: this.card.early };
      }
    }
    const { adapter, call } = await start(
      moduleWith({ controllers: [Scoped], providers: [Card] }),
    );
    const replies = await Promise.all(
      ["first-card", "second-card"].map(async (card) =>
        read(await call("/scoped", json({ card }))),
      ),
    );
    expect(replies).toEqual([
      [201, true, { card: "first-card", early: MEDIA_TYPE }],
      [201, true, { card: "second-card", early: MEDIA_TYPE }],
    ]);
    expect((await adapter.fetch("/scoped", json({}))).status).toBe(415);
  });
});
