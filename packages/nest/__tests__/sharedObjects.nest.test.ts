/**
 * What the adapter hands to a request, a hook or a connection is that
 * request's own, or frozen. A before-write hook's `body` for an empty or a
 * streamed answer is one object for every response, so it is frozen; a
 * `Response` a route sends is written as a copy, so the hooks and the
 * headers of one request never reach the `Response` a route keeps; and each
 * gateway connection gets its own copy of the router-wide upgrade data, so
 * a gateway writing to `client.data.custom` changes that connection's alone.
 * @bunnery/common's `sharedResponse.test.ts` and `sharedUpgradeData.test.ts`
 * cover its adapter.
 *
 * `reflect-metadata` is imported last per the import-sort rule; it still
 * executes before any decorator does.
 */
import type {
  BunBeforeWriteBody,
  BunBeforeWriteContext,
} from "../lib/BunHttpAdapter";
import type { BunRequest, BunResponse, WebSocketClient } from "@bunnery/common";
import type { INestApplication } from "@nestjs/common";
import type { OnGatewayConnection } from "@nestjs/websockets";
import { Controller, Get, HttpCode, Module, Req, Res } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { WebSocketGateway } from "@nestjs/websockets";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunWebSocketAdapter } from "../lib/BunWebSocketAdapter";
import "reflect-metadata";

/** The `Response` the `denied` route sends on every request. */
const DENIED = new Response(null, { status: 403 });

@Controller("shared")
class SharedController {
  @Get("none")
  @HttpCode(204)
  none() {}

  @Get("stream")
  stream(@Res() res: BunResponse) {
    res.write("a");
    setTimeout(() => void res.end("b"), 5);
  }

  @Get("denied")
  denied(@Req() req: BunRequest, @Res() res: BunResponse) {
    const user = req.getHeader("x-user");
    if (typeof user === "string") {
      res.cookie("session", `session-of-${user}`);
    }
    res.send(DENIED);
  }
}

@Module({ controllers: [SharedController] })
class SharedModule {}

/** An application on a fresh adapter, initialised (driven through `fetch`). */
async function start(adapter: BunHttpAdapter): Promise<INestApplication> {
  const app = await NestFactory.create(SharedModule, adapter, {
    logger: false,
  });
  await app.init();
  return app;
}

describe("a before-write hook's body", () => {
  for (const path of ["/shared/none", "/shared/stream"]) {
    it(`${path}: frozen, so a hook's write reaches no later response`, async () => {
      const adapter = new BunHttpAdapter(0);
      const seen: { frozen: boolean; refused: boolean; body: unknown }[] = [];
      adapter.addBeforeWriteHook((context: BunBeforeWriteContext) => {
        const body = context.body as BunBeforeWriteBody & { owner?: string };
        const entry = {
          frozen: Object.isFrozen(body),
          refused: false,
          body: { ...body },
        };
        try {
          body.owner = context.request.getHeader("x-user") ?? undefined;
        } catch (error) {
          entry.refused = error instanceof TypeError;
        }
        seen.push(entry);
      });
      const app = await start(adapter);
      try {
        for (const user of ["alice", "bob"]) {
          await (
            await adapter.fetch(path, { headers: { "x-user": user } })
          ).text();
        }
      } finally {
        await app.close();
      }
      expect(seen).toHaveLength(2);
      for (const entry of seen) {
        expect(entry.frozen).toBe(true);
        expect(entry.refused).toBe(true);
        expect(entry.body).not.toHaveProperty("owner");
      }
    });
  }

  it("a Response sent by a route: the response written, and the route's left as it was", async () => {
    const adapter = new BunHttpAdapter(0);
    const values: unknown[] = [];
    adapter.addBeforeWriteHook((context: BunBeforeWriteContext) => {
      const body = context.body;
      values.push(body.kind === "response" && body.value === context.native);
      context.headers.set("x-checked", "yes");
    });
    const app = await start(adapter);
    try {
      const alice = await adapter.fetch("/shared/denied", {
        headers: { "x-user": "alice" },
      });
      const anonymous = await adapter.fetch("/shared/denied");
      expect(alice.headers.getSetCookie()).toEqual([
        "session=session-of-alice; Path=/; SameSite=Lax",
      ]);
      expect(anonymous.status).toBe(403);
      expect(anonymous.headers.getSetCookie()).toEqual([]);
      expect(anonymous.headers.get("x-checked")).toBe("yes");
    } finally {
      await app.close();
    }
    expect(values).toEqual([true, true]);
    expect([...DENIED.headers]).toEqual([]);
  });
});

/** The data the gateway's connections carry under `custom`. */
interface Custom {
  session: { user?: string };
}

/** `custom` of every connection the gateway saw, as it was on arrival. */
const arrived: string[] = [];

@WebSocketGateway({ namespace: "/live" })
class LiveGateway implements OnGatewayConnection {
  handleConnection(client: WebSocketClient<Custom>) {
    arrived.push(JSON.stringify(client.data.custom));
    // What a gateway does once it has authenticated the connection.
    const user = new URL(`http://h${client.data.originalUrl}`).searchParams.get(
      "u",
    );
    if (user !== null) {
      client.data.custom.session.user = user;
    }
  }
}

@Module({ providers: [LiveGateway] })
class GatewayModule {}

describe("a gateway's client.data.custom from the router-wide upgrade data", () => {
  it("is each connection's own: one's write is never the next one's", async () => {
    const httpAdapter = new BunHttpAdapter<Custom>(0);
    const defaults = { custom: { session: {} } };
    httpAdapter.setWebSocketUpgradeData(defaults);
    const app = await NestFactory.create(GatewayModule, httpAdapter, {
      logger: false,
    });
    app.useWebSocketAdapter(
      new BunWebSocketAdapter({
        httpAdapter,
        localOptions: {
          newInstance: false,
          getServer: () => httpAdapter.getBunServer(),
        },
      }),
    );
    await app.listen(0);
    const port = Number(httpAdapter.listeningPort);
    try {
      for (const query of ["?u=alice", ""]) {
        const before = arrived.length;
        const client = new WebSocket(`ws://127.0.0.1:${port}/live${query}`);
        await new Promise<void>((resolve, reject) => {
          client.addEventListener("open", () => resolve(), { once: true });
          client.addEventListener(
            "error",
            () => reject(new Error("no upgrade")),
            { once: true },
          );
        });
        const deadline = Date.now() + 2000;
        while (arrived.length === before && Date.now() < deadline) {
          await Bun.sleep(5);
        }
        client.close();
      }
    } finally {
      await app.close();
    }
    expect(arrived).toEqual(['{"session":{}}', '{"session":{}}']);
    expect(defaults).toEqual({ custom: { session: {} } });
  });
});
