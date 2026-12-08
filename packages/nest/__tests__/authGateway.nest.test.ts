/**
 * `@kingsleyweb/bun-nest/auth` on a gateway (bun-auth plan §6, PR-A2): the
 * session of a WebSocket handshake, looked up from the upgrade request's
 * cookie as the client connects, and `AuthGuard`, `@RequireRoles()`,
 * `@AllowAnonymous()`, `@Session()` and `@CurrentUser()` on its messages.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { AuthSession } from "@kingsleyweb/bun-auth";
import type { INestApplication } from "@nestjs/common";
import type { BunNestWebSocketClient } from "../lib/BunWebSocketAdapter";
import type { AppAuth } from "./authFixtures";
import type { WsTestClient } from "./helpers";
import { Module, UseGuards } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import {
  AllowAnonymous,
  AuthGuard,
  AuthModule,
  CurrentUser,
  RequireRoles,
  Session,
} from "../lib/auth";
import { MessageEventTypes } from "../lib/BunWebSocketAdapter";
import { makeAuth, setRole, signUp } from "./authFixtures";
import { connectWs } from "./helpers";
import "reflect-metadata";

type AppSession = AuthSession<AppAuth>;

const { EVENT } = MessageEventTypes;

const auth = makeAuth();

@WebSocketGateway({ path: "/live" })
@UseGuards(AuthGuard)
class LiveGateway {
  @SubscribeMessage("whoami")
  whoami(
    @CurrentUser() user: AppSession["user"],
    @Session() found: AppSession,
  ) {
    return {
      event: "whoami",
      data: { email: user.email, sameUser: found.session.userId === user.id },
    };
  }

  @SubscribeMessage("admin")
  @RequireRoles("admin")
  admin() {
    return { event: "admin", data: { admin: true } };
  }

  @SubscribeMessage("open")
  @AllowAnonymous()
  open(@CurrentUser() user: AppSession["user"] | null) {
    return { event: "open", data: { email: user?.email ?? null } };
  }

  /** What bun-common copied from the handshake's `req.user`. */
  @SubscribeMessage("data")
  @AllowAnonymous()
  data(@ConnectedSocket() client: BunNestWebSocketClient) {
    const user = client.data.user as { email?: string } | undefined;
    return { event: "data", data: { email: user?.email ?? null } };
  }
}

@Module({
  imports: [AuthModule.forRoot({ auth, warn: false })],
  providers: [LiveGateway],
})
class AppModule {}

let app: INestApplication;
let adapter: BunHttpAdapter;
let base: string;
const clients: WsTestClient[] = [];

beforeAll(async () => {
  adapter = new BunHttpAdapter(0);
  app = await NestFactory.create(AppModule, adapter, { logger: false });
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  await app.listen(0);
  base = `ws://127.0.0.1:${adapter.listeningPort}`;
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await app?.close();
});

/** Connects to the gateway, with `cookie` on the handshake when given. */
async function connect(cookie?: string): Promise<WsTestClient> {
  const client = await connectWs(
    `${base}/live`,
    2000,
    cookie === undefined ? undefined : { cookie },
  );
  clients.push(client);
  return client;
}

/**
 * Sends one event and resolves with the first frame after it that answers
 * it or is an `exception`.
 */
async function reply(client: WsTestClient, event: string): Promise<unknown> {
  const before = client.received.length;
  client.send({ type: EVENT, namespace: "/", data: [event, {}] });
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const frame = client.received
      .slice(before)
      .map((raw) => JSON.parse(raw) as { data?: unknown[] })
      .find((m) => m.data?.[0] === event || m.data?.[0] === "exception");
    if (frame) return frame.data;
    await Bun.sleep(5);
  }
  throw new Error(`no reply to ${event}`);
}

/** Signs a user up through the application's mounted handler. */
function signedUp() {
  return signUp((url, init) => adapter.fetch(url, init), auth);
}

describe("AuthGuard on a gateway: the handshake's session", () => {
  it("answers a message with the handshake's user, and refuses it without one (401)", async () => {
    const { cookie, email } = await signedUp();
    const known = await connect(cookie);
    expect(await reply(known, "whoami")).toEqual([
      "whoami",
      { email, sameUser: true },
    ]);
    const anonymous = await connect();
    expect(await reply(anonymous, "whoami")).toEqual([
      "exception",
      {
        status: 401,
        code: "UNAUTHORIZED",
        message: "A session is required.",
      },
    ]);
  });

  it("@RequireRoles(): 403 without the role, the message answered with it", async () => {
    const { cookie, userId } = await signedUp();
    const plain = await connect(cookie);
    expect(await reply(plain, "admin")).toEqual([
      "exception",
      {
        status: 403,
        code: "FORBIDDEN",
        message: "The signed-in user does not have a role this route requires.",
      },
    ]);
    await setRole(auth, userId, "admin");
    // The session is the handshake's: a client connecting after the change
    // reads the new role.
    const promoted = await connect(cookie);
    expect(await reply(promoted, "admin")).toEqual(["admin", { admin: true }]);
  });

  it("@AllowAnonymous(): a client without a session is answered, its user null", async () => {
    expect(await reply(await connect(), "open")).toEqual([
      "open",
      { email: null },
    ]);
    const { cookie, email } = await signedUp();
    expect(await reply(await connect(cookie), "open")).toEqual([
      "open",
      { email },
    ]);
  });

  it("bun-common carries the handshake's user on the client's data", async () => {
    const { cookie, email } = await signedUp();
    expect(await reply(await connect(cookie), "data")).toEqual([
      "data",
      { email },
    ]);
    // The control: no cookie at the handshake, no user.
    expect(await reply(await connect(), "data")).toEqual([
      "data",
      { email: null },
    ]);
  });

  it("looks the session up once per connection, at the handshake", async () => {
    const { cookie } = await signedUp();
    const original = auth.api.getSession;
    let lookups = 0;
    (auth.api as { getSession: unknown }).getSession = (
      ...args: Parameters<typeof original>
    ) => {
      lookups += 1;
      return original(...args);
    };
    try {
      const client = await connect(cookie);
      expect(lookups).toBe(1);
      await reply(client, "whoami");
      await reply(client, "whoami");
      expect(lookups).toBe(1);
    } finally {
      (auth.api as { getSession: unknown }).getSession = original;
    }
  });
});
