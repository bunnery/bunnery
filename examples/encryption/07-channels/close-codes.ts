/**
 * How an encrypted channel ends when a key is missing or late, seen from a
 * recording proxy between the page and the server.
 *
 * ```bash
 * bun 07-channels/close-codes.ts
 * ```
 *
 * - **`1008 UNKNOWN_KEY`**: the server no longer has the key the page
 *   encrypted for (it moved to a new one). When `publicKeys` is a function,
 *   the page loads its keys again and tries once more, by itself.
 * - **`1011 ENCRYPTION_UNAVAILABLE`**: the server could not load its own
 *   keys. It logs why (at most once in 10 seconds), and the page connects
 *   again later.
 * - **`4700 KEY_UNAVAILABLE`**: the page could not load the public key. It
 *   closes the socket itself, logs why through the client's `logger`, and
 *   connects again later.
 * - **`1008 WRONG_ROUTE`**: the hello was sealed for another path. Behind
 *   a proxy that changes the path (`/v1/support` to `/support`), give
 *   `handler()` the path the client called, `path: (data) => "/v1" +
 *   data.path`, and it opens.
 * - **`1008 HELLO_TIMEOUT`**: a socket that sends no hello within 10 seconds
 *   is closed by the server. This step waits those 10 seconds.
 * - The close code and its reason travel in clear, and anyone on the way
 *   can write one: never put a secret in a reason.
 */
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import type { ChannelHandlerOptions } from "@bunnery/common";
import { defineChannel } from "@bunnery/common";
import { channelContract } from "@bunnery/contract";
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { z } from "zod";
import { createApp, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("How an encrypted channel ends: the key close codes");

const Message = z.object({ text: z.string().min(1) });
const support = channelContract({
  path: "/support",
  receives: { say: Message },
  sends: { said: Message },
  replies: { say: "said" },
  encrypted: true,
});
const secure = defineChannel(support);

/** Serves the channel with `decryptor`, behind the recording proxy. */
async function serveWith(
  decryptor: ReturnType<typeof createDecryptor>,
  options: {
    /** The path the client called, for `handler()`. */
    path?: ChannelHandlerOptions["path"];
    /** How the proxy changes the path on the way. */
    rewrite?: (target: string) => string;
  } = {},
) {
  const app = createApp();
  app.ws(
    secure.path,
    secure.checks(),
    secure.handler(
      { say: (_ws, { text }) => ({ text: `we got: ${text}` }) },
      options.path === undefined
        ? { decryptor }
        : { decryptor, path: options.path },
    ),
  );
  return await serve(
    app,
    options.rewrite === undefined ? undefined : { rewrite: options.rewrite },
  );
}

/** A page's client log, kept to read. */
function pageLogger() {
  const warnings: string[] = [];
  const errors: string[] = [];
  return {
    warnings,
    errors,
    logger: {
      warn: (message: unknown) => void warnings.push(String(message)),
      error: (message: unknown) => void errors.push(String(message)),
    },
  };
}

/* ------------------------------------------------------------------ */
step("1008 UNKNOWN_KEY: the server moved to a new key; the page reloads");
{
  const next = generateEncryptionKeys({ id: "next" });
  const served = await serveWith(createDecryptor({ keys: next.privateKey }));
  // The page loads its keys with a function: an old copy first, as a cached
  // page would have, then the server's current one.
  const loads: string[] = [];
  const encryptor = createEncryptor({
    publicKeys: () => {
      const key = loads.length === 0 ? keys.publicKey : next.publicKey;
      loads.push(loads.length === 0 ? "old" : "current");
      return key;
    },
  });
  const api = createClient({ baseUrl: served.proxy.url });
  const page = channel(api, support, { encryptor, reconnect: false });
  try {
    checkEqual(
      "the request still gets its answer",
      await page.request("say", { text: "hello" }),
      { text: "we got: hello" },
    );
    show("what went past", served.proxy.closes());
    checkEqual(
      "the server closed the first socket with 1008 UNKNOWN_KEY",
      served.proxy.closes()[0],
      { by: "server", code: 1008, reason: "UNKNOWN_KEY" },
    );
    checkEqual("the page loaded its keys again, once", loads, [
      "old",
      "current",
    ]);
  } finally {
    page.close();
    await served.close();
  }
}

/* ------------------------------------------------------------------ */
step("1011 ENCRYPTION_UNAVAILABLE: the server cannot load its own keys");
{
  // The channel's handler logs through the default logger: kept here by
  // standing in for the console for this step.
  const printed: string[] = [];
  const saved = { error: console.error, warn: console.warn };
  console.error = (...parts: unknown[]) =>
    void printed.push(parts.map(String).join(" "));
  console.warn = console.error;
  const app = createApp();
  app.ws(
    secure.path,
    secure.checks(),
    secure.handler(
      { say: (_ws, { text }) => ({ text }) },
      {
        decryptor: createDecryptor({
          keys: () => Promise.reject(new Error("the secret store is down")),
        }),
      },
    ),
  );
  const served = await serve(app);
  const page = pageLogger();
  const api = createClient({
    baseUrl: served.proxy.url,
    logger: { ...page.logger, debug: () => {} },
  });
  const room = channel(api, support, {
    encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    reconnect: { initialMs: 60_000, maxMs: 60_000 },
  });
  try {
    await waitFor("a close", () => served.proxy.closes().length > 0);
    checkEqual(
      "closed by the server: 1011 ENCRYPTION_UNAVAILABLE",
      served.proxy.closes()[0],
      { by: "server", code: 1011, reason: "ENCRYPTION_UNAVAILABLE" },
    );
    await waitFor("the page to wait for its next try", () =>
      ["reconnecting", "connecting"].includes(room.state),
    );
    check(
      "the page connects again later: it did not stop",
      room.state !== "closed",
      room.state,
    );
    show("the server's log", printed);
    check(
      "the server logged that a hello could not be opened",
      printed.some((line) => line.includes("could not be opened")),
      printed,
    );
  } finally {
    console.error = saved.error;
    console.warn = saved.warn;
    room.close();
    await served.close();
  }
}

/* ------------------------------------------------------------------ */
step("4700 KEY_UNAVAILABLE: the page cannot load the public key");
{
  const served = await serveWith(createDecryptor({ keys: keys.privateKey }));
  const page = pageLogger();
  const api = createClient({
    baseUrl: served.proxy.url,
    logger: { ...page.logger, debug: () => {} },
  });
  const room = channel(api, support, {
    encryptor: createEncryptor({
      publicKeys: () => Promise.reject(new Error("the key route is down")),
    }),
    reconnect: { initialMs: 60_000, maxMs: 60_000 },
  });
  try {
    await waitFor("a close", () => served.proxy.closes().length > 0);
    checkEqual(
      "closed by the page itself: 4700 KEY_UNAVAILABLE",
      served.proxy.closes()[0],
      { by: "client", code: 4700, reason: "KEY_UNAVAILABLE" },
    );
    show("the page's log", [...page.warnings, ...page.errors]);
    check(
      "the page logged why, beside the code",
      [...page.warnings, ...page.errors].some((line) =>
        line.includes(
          "the public key could not be loaded: the key route is down",
        ),
      ),
      page,
    );
    check("and connects again later", room.state !== "closed", room.state);
  } finally {
    room.close();
    await served.close();
  }
}

/* ------------------------------------------------------------------ */
step("1008 WRONG_ROUTE: a proxy that changes the path, then handler()'s path");
{
  /** Asks once through a proxy that strips `/v1`: the answer, or why it ended. */
  const askThrough = async (
    path: ChannelHandlerOptions["path"],
  ): Promise<{ answer: unknown; closes: unknown }> => {
    const served = await serveWith(createDecryptor({ keys: keys.privateKey }), {
      rewrite: (target) => target.replace(/^\/v1/, ""),
      path,
    });
    const api = createClient({ baseUrl: `${served.proxy.url}/v1` });
    const room = channel(api, support, {
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
      reconnect: false,
    });
    try {
      const answer = await room
        .request("say", { text: "hello" })
        .catch((error: unknown) => (error as Error).name);
      return { answer, closes: served.proxy.closes() };
    } finally {
      room.close();
      await served.close();
    }
  };
  const without = await askThrough(undefined);
  show("without path", without);
  checkEqual(
    "without path: closed by the server, 1008 WRONG_ROUTE",
    (without.closes as unknown[])[0],
    { by: "server", code: 1008, reason: "WRONG_ROUTE" },
  );
  const fixed = await askThrough((data) => `/v1${data.path}`);
  checkEqual(
    'with path: (data) => "/v1" + data.path, it answers',
    fixed.answer,
    { text: "we got: hello" },
  );
}

/* ------------------------------------------------------------------ */
step("1008 HELLO_TIMEOUT: a socket that never says hello (10 seconds)");
{
  const served = await serveWith(createDecryptor({ keys: keys.privateKey }));
  const silent = new WebSocket(
    `${served.proxy.url.replace("http", "ws")}/support`,
  );
  const ended = Promise.withResolvers<CloseEvent>();
  silent.onclose = ended.resolve;
  const started = performance.now();
  const { code, reason } = await ended.promise;
  const seconds = Math.round((performance.now() - started) / 1000);
  show("closed after", `${seconds} s`);
  checkEqual(
    "closed by the server: 1008 HELLO_TIMEOUT",
    [code, reason],
    [1008, "HELLO_TIMEOUT"],
  );
  await served.close();
}

summary();
