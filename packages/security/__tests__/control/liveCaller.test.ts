/**
 * Who is on a live connection, over SSE and the WebSocket alike: the same
 * step lets them in as on every route (`onBehalfOf` and the break-glass
 * session included), and the hub asks the host again while the connection is
 * open. An operator signed out, or who is now someone else, is disconnected;
 * a host that cannot answer for a moment keeps everybody.
 */
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import type { BunRequest } from "@kingsleyweb/bun-common";
import { afterEach, describe, expect, it } from "bun:test";
import type { Operator, SecurityApiOptions } from "../../lib/control/index";
import { base32Decode, totpCode } from "../../lib/control/audit/breakglass";
import { recorder } from "./liveFixtures";
import { testApi } from "./helpers";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A listening API whose host answers through `host.answer`, remembering it per native request as bun-auth does. */
async function mounted(options: Partial<SecurityApiOptions> = {}) {
  const host = {
    answer: (req: BunRequest): Operator | null | Promise<Operator | null> => {
      const id = req.request.headers.get("x-op");
      const real = req.request.headers.get("x-real");
      return id === null
        ? null
        : { id, ...(real === null ? {} : { realActor: { id: real } }) };
    },
  };
  const remembered = new WeakMap<
    Request,
    ReturnType<(typeof host)["answer"]>
  >();
  const test = testApi({
    authenticate: (req) => {
      let found = remembered.get(req.request);
      if (found === undefined) {
        found = host.answer(req);
        remembered.set(req.request, found);
      }
      return found;
    },
    ...options,
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(test.api.basePath, test.api.router);
  test.api.live.attach(app);
  const server = await app.listen(0);
  cleanups.push(
    () => test.api.live.close(),
    async () => await app.close(),
  );
  const base = `127.0.0.1:${server.port}${test.api.basePath}/live`;
  return { ...test, host, hub: test.api.live.hub, base };
}

/** A connection, however it is carried. */
interface Connection {
  /** Whether it was let in. */
  readonly opened: boolean;
  /** Resolves when the server ends it. */
  readonly ended: Promise<unknown>;
}

/** Opens a connection to `base` with `headers`, subscribed to a topic. */
const TRANSPORTS: Record<
  "SSE" | "WebSocket",
  (base: string, headers: Record<string, string>) => Promise<Connection>
> = {
  SSE: async (base, headers) => {
    const controller = new AbortController();
    cleanups.push(() => controller.abort());
    const response = await fetch(`http://${base}?topics=policy:global`, {
      headers,
      signal: controller.signal,
    });
    return {
      opened: response.ok,
      ended: response.text().catch(() => undefined),
    };
  },
  WebSocket: async (base, headers) => {
    const ws = new WebSocket(`ws://${base}`, { headers });
    cleanups.push(() => ws.close());
    const ended = new Promise((resolve) => {
      ws.onclose = resolve;
    });
    const opened = await new Promise<boolean>((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
    });
    return { opened, ended };
  },
};

describe.each(["SSE", "WebSocket"] as const)("%s", (transport) => {
  const connect = TRANSPORTS[transport];

  it('onBehalfOf "refuse" refuses someone acting for another, audited; the operator alone is let in', async () => {
    const { base, hub, call } = await mounted({ onBehalfOf: "refuse" });
    const refused = await connect(base, { "x-op": "alice", "x-real": "xav" });
    expect(refused.opened).toBe(false);
    expect(hub.size).toBe(0);
    const { items } = (await call("GET", "/audit?action=access.refused")).body;
    expect(items.length).toBe(1);
    expect(items[0].entry).toMatchObject({
      reason: "acting_on_behalf",
      route: "GET /live",
      actor: { id: "alice", realActor: { id: "xav" } },
    });
    expect((await connect(base, { "x-op": "alice" })).opened).toBe(true);
  });

  it('onBehalfOf "read-only" and "allow" let them in: a live connection only reads', async () => {
    for (const onBehalfOf of ["read-only", "allow"] as const) {
      const { base } = await mounted({ onBehalfOf });
      const { opened } = await connect(base, {
        "x-op": "alice",
        "x-real": "xav",
      });
      expect([onBehalfOf, opened]).toEqual([onBehalfOf, true]);
    }
  });

  it("closes when the host no longer accepts the operator; one it accepts stays", async () => {
    const { base, host, hub } = await mounted();
    const gone = await connect(base, { "x-op": "alice" });
    await connect(base, { "x-op": "bob" });
    expect(hub.size).toBe(2);
    await hub.reauthorize();
    expect(hub.size).toBe(2);
    const before = host.answer;
    host.answer = (req) =>
      req.request.headers.get("x-op") === "alice" ? null : before(req);
    await hub.reauthorize();
    await gone.ended;
    expect(hub.size).toBe(1);
    expect(hub.sessionsOf({ id: "bob" })).toBe(1);
  });

  it('closes when the sign-in is now someone else\'s, or acts for another under "refuse"', async () => {
    for (const now of [
      { id: "carol" },
      { id: "alice", sessionId: "s2" },
      { id: "alice", realActor: { id: "xav" } },
    ]) {
      const { base, host, hub } = await mounted({ onBehalfOf: "refuse" });
      const open = await connect(base, { "x-op": "alice" });
      host.answer = () => now;
      await hub.reauthorize();
      await open.ended;
      expect(hub.size).toBe(0);
    }
  });

  it("a host that fails keeps everybody for 4 checks, and an answer starts the count again", async () => {
    const { base, host, hub } = await mounted();
    const open = await connect(base, { "x-op": "alice" });
    const { answer } = host;
    const down = () => {
      throw new Error("the session store is down");
    };
    for (let round = 0; round < 2; round++) {
      host.answer = down;
      for (let i = 0; i < 4; i++) await hub.reauthorize();
      expect(hub.size).toBe(1);
      host.answer = answer;
      await hub.reauthorize();
      expect(hub.size).toBe(1);
    }
    host.answer = down;
    for (let i = 0; i < 5; i++) await hub.reauthorize();
    await open.ended;
    expect(hub.size).toBe(0);
  });

  it("is closed after an hour, to be opened again with the current sign-in", async () => {
    const { base, hub, clock } = await mounted();
    const open = await connect(base, { "x-op": "alice" });
    clock.advance(3_599_000);
    await hub.reauthorize();
    expect(hub.size).toBe(1);
    clock.advance(1_000);
    await hub.reauthorize();
    await open.ended;
    expect(hub.size).toBe(0);
  });

  it("a break-glass session opens one, and it closes when the session expires", async () => {
    const totpSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const { base, hub, clock, call } = await mounted({
      breakGlass: {
        passwordHash: await Bun.password.hash("pw", {
          algorithm: "argon2id",
          memoryCost: 4096,
          timeCost: 1,
        }),
        totpSecret,
      },
    });
    const { token, header } = (
      await call(
        "POST",
        "/break-glass/session",
        {
          password: "pw",
          code: totpCode(
            base32Decode(totpSecret),
            Math.floor(clock.now() / 30_000),
          ),
        },
        null,
      )
    ).body;
    const open = await connect(base, { [header]: token });
    expect(open.opened).toBe(true);
    await hub.reauthorize();
    expect(hub.size).toBe(1);
    clock.advance(15 * 60_000);
    await hub.reauthorize();
    await open.ended;
    expect(hub.size).toBe(0);
  });
});

it("SSE: a stream that has sent no event resumes from where it subscribed", async () => {
  const { base } = await mounted();
  const controller = new AbortController();
  cleanups.push(() => controller.abort());
  const response = await fetch(`http://${base}?topics=policy:global`, {
    headers: { "x-op": "alice" },
    signal: controller.signal,
  });
  const { value } = await response.body!.getReader().read();
  const text = new TextDecoder().decode(value);
  expect(text).toContain("event: subscribed");
  expect(text).toMatch(/^id: [\da-f]+:\d+$/m);
});

it("a host that never answers does not stop the access re-check", async () => {
  let allowed = true;
  const { hub } = await mounted({ authorize: () => allowed });
  const viewer = recorder();
  await hub
    .open({ id: "vic" }, viewer, () => new Promise(() => {}))
    .subscribe(["policy:global"]);
  void hub.reauthorize();
  await Bun.sleep(5);
  expect(viewer.closed).toBeUndefined();
  allowed = false;
  void hub.reauthorize();
  for (let i = 0; viewer.closed === undefined && i < 500; i++)
    await Bun.sleep(5);
  expect(viewer.closed?.code).toBe(4403);
});
