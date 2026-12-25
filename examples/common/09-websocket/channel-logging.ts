/**
 * What a validated channel logs: a handler that throws, and a reply that
 * fails its contract, are logged as errors and nothing is sent; the socket
 * stays open. A frame that breaks the contract is answered with an error
 * frame instead. A channel logs to the console (it takes no logger of its
 * own, nor the adapter's), so this example captures `console.error`.
 *
 * ```bash
 * bun 09-websocket/channel-logging.ts
 * ```
 */
import { BunHttpAdapter, defineChannel, noopLogger } from "@bunnery/common";
import { z } from "zod";
import { check, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { connect } from "./helpers/client";

title("What a validated channel logs");

/** What reached `console.error`, as text: the channel's records. */
const logged: string[] = [];
const consoleError = console.error;
console.error = (...parts: unknown[]) => {
  logged.push(
    parts
      .map((part) =>
        part instanceof Error
          ? part.message
          : typeof part === "string"
            ? part
            : "",
      )
      .filter(Boolean)
      .join(" "),
  );
};

const desk = defineChannel({
  path: "/desk",
  receives: {
    ask: z.object({ question: z.string().min(1) }),
    crash: null,
  },
  sends: {
    answer: z.object({ text: z.string().min(1) }),
  },
  replies: { ask: "answer" },
});

const adapter = new BunHttpAdapter(0, { logger: noopLogger });
adapter.ws(
  desk.path,
  desk.handler({
    ask(_ws, msg) {
      // An empty question gets an empty answer: a reply off its contract.
      return { text: msg.question === "?" ? "" : `you asked ${msg.question}` };
    },
    crash() {
      throw new Error("the help desk is on fire");
    },
  }),
  desk.options(),
);
await adapter.listen(0);
const client = await connect(`${adapter.url.replace(/^http/, "ws")}/desk`);

/** The channel's records so far. */
function errors(): string[] {
  return logged;
}

try {
  /* ---------------------------------------------------------------- */
  step("A handler that throws: logged, nothing sent, the socket open");

  client.socket.send(JSON.stringify({ type: "crash" }));
  await waitFor("the throw logged", () => errors().length >= 1);
  const thrown = errors()[0] ?? "";
  show("logged", thrown);
  check(
    "an error record naming the handler's error",
    thrown.includes("a channel handler threw") &&
      thrown.includes("the help desk is on fire"),
    thrown,
  );

  client.socket.send(
    JSON.stringify({ type: "ask", id: "q-1", data: { question: "hours" } }),
  );
  const reply = await client.waitForText("the reply", (text) =>
    text.includes("q-1"),
  );
  check("the socket still answers", reply.includes("you asked hours"), reply);

  /* ---------------------------------------------------------------- */
  step("A reply off its contract: logged, nothing sent");

  const before = errors().length;
  client.socket.send(
    JSON.stringify({ type: "ask", id: "q-2", data: { question: "?" } }),
  );
  await waitFor("the bad reply logged", () => errors().length > before);
  show("logged", errors().at(-1));
  check(
    "it says the reply failed its contract",
    errors().at(-1)?.includes("a channel reply failed its contract") === true,
  );
  check("a record for the refused reply", errors().length === before + 1);
  client.socket.send(
    JSON.stringify({ type: "ask", id: "q-3", data: { question: "again" } }),
  );
  const next = await client.waitForText("the next reply", (text) =>
    text.includes("q-3"),
  );
  check(
    "no reply was sent for q-2",
    !client.texts().some((text) => text.includes("q-2")),
    next,
  );

  /* ---------------------------------------------------------------- */
  step("A frame off the contract: answered with an error frame");

  client.socket.send(
    JSON.stringify({ type: "ask", id: "q-4", data: { question: "" } }),
  );
  const refused = await client.waitForText("the error frame", (text) =>
    text.includes("q-4"),
  );
  show("answered", refused);
  check("an error frame for q-4", refused.includes('"type":"error"'), refused);
} finally {
  client.socket.close();
  await adapter.close();
  console.error = consoleError;
}

summary();
