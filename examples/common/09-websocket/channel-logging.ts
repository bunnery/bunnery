/**
 * What a validated channel logs, and where: a handler that throws and a reply
 * that fails its contract are logged as errors and nothing is sent; the
 * socket stays open. A frame that breaks the contract is answered with an
 * error frame instead. The records go to the logger of the adapter whose
 * `ws()` serves the channel, read as each is written (so a `setLogger()`
 * after the mount is followed), or to the logger `handler()` is given. The
 * console sees none of them.
 *
 * ```bash
 * bun 09-websocket/channel-logging.ts
 * ```
 */
import type { LogEvent } from "@bunnery/common";
import {
  BunHttpAdapter,
  createTestLogger,
  defineChannel,
} from "@bunnery/common";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { connect } from "./helpers/client";

title("What a validated channel logs, and where");

/** What reached `console.error` and `console.warn`: nothing, from a served channel. */
const consoleLines: string[] = [];
const consoleError = console.error;
const consoleWarn = console.warn;
console.error = (...parts: unknown[]) =>
  void consoleLines.push(String(parts[0]));
console.warn = (...parts: unknown[]) =>
  void consoleLines.push(String(parts[0]));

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

/** A channel that lets a message off its contract through, with a warning. */
const notes = defineChannel({
  path: "/notes",
  receives: { note: z.object({ text: z.string() }) },
  sends: {},
  messageValidation: { in: "warn" },
});

/** The adapter's logger, until `setLogger()` swaps in `later`. */
const first = createTestLogger();
const later = createTestLogger();
/** The `notes` channel's own logger. */
const own = createTestLogger();

const adapter = new BunHttpAdapter(0, { logger: first.logger });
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
adapter.ws(notes.path, notes.handler({ note() {} }, { logger: own.logger }));
await adapter.listen(0);
const base = adapter.url.replace(/^http/, "ws");
const client = await connect(`${base}/desk`);

/** One record as text: its level, its message and its error's. */
function line(event: LogEvent | undefined): string {
  if (event === undefined) return "";
  const error = event.error === undefined ? "" : `: ${event.error.message}`;
  return `${event.level} ${event.message}${error}`;
}

/** The adapter's first logger's records so far. */
function errors(): LogEvent[] {
  return first.events;
}

try {
  /* ---------------------------------------------------------------- */
  step("A handler that throws: logged, nothing sent, the socket open");

  client.socket.send(JSON.stringify({ type: "crash" }));
  await waitFor("the throw logged", () => errors().length >= 1);
  const thrown = line(errors()[0]);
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
  show("logged", line(errors().at(-1)));
  check(
    "it says the reply failed its contract",
    line(errors().at(-1)).includes("a channel reply failed its contract"),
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

  /* ---------------------------------------------------------------- */
  step("A logger set after the mount: the channel follows it");

  const logged = errors().length;
  adapter.setLogger(later.logger);
  client.socket.send(JSON.stringify({ type: "crash" }));
  await waitFor("the throw logged", () => later.events.length >= 1);
  show("logged", line(later.events[0]));
  check(
    "the new logger has it",
    line(later.events[0]).includes("the help desk is on fire"),
  );
  checkEqual("the old logger has nothing more", errors().length, logged);

  /* ---------------------------------------------------------------- */
  step("handler({ logger }): a channel's own logger");

  const writer = await connect(`${base}/notes`);
  writer.socket.send(JSON.stringify({ type: "note", data: { text: 42 } }));
  await waitFor("the warning logged", () => own.events.length >= 1);
  writer.socket.close();
  show("logged", line(own.events[0]));
  checkEqual("a warning", line(own.events[0]), "warn contract mismatch");
  checkEqual(
    "the adapter's logger has nothing from it",
    later.events.length,
    1,
  );
  checkEqual("the console saw nothing", consoleLines, []);
} finally {
  client.socket.close();
  await adapter.close();
  console.error = consoleError;
  console.warn = consoleWarn;
}

summary();
