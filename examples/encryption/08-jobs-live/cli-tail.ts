/**
 * An ops command that tails a queue's failures from the jobs API, over its
 * encrypted socket, signed in with a bearer token.
 *
 * ```bash
 * bun 08-jobs-live/cli-tail.ts
 * ```
 *
 * The command's core is `tailFailures()` below: what a real one would run
 * with the API's address, a token and the server's public key from its
 * environment. Here it runs against an API served in the same process.
 *
 * - **`createSocket`** makes the `WebSocket` itself, so it can send the
 *   `authorization` header the server's `authorize` reads. A browser cannot
 *   send headers on a WebSocket and signs in with a cookie instead. Pass the
 *   `protocols` on unchanged: the client sealed them.
 * - **`reconnect`**: a command that runs for hours reconnects by itself and
 *   resumes; one that should end at the first close says `reconnect: false`.
 * - **The state line**: `onChange` prints each change of `state` with its
 *   `reason`, so an operator sees "reconnecting: going-away" when the API
 *   restarts.
 */
import type { JobsLive } from "@bunnery/jobs/api/contract";
import { createEncryptor } from "@bunnery/encryption";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { decryptor, keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";
import { serveJobs } from "./helpers/jobs";

/** What {@link tailFailures} takes: what a command reads from its flags and environment. */
interface TailOptions {
  /** The socket's address, `wss://…/ws`. */
  url: string;
  /** The bearer token the API's `authorize` checks. */
  token: string;
  /** The server's public key, `bxk1.…`. */
  publicKey: string;
  /** The queue to tail. */
  queue: string;
  /** Where each line goes: `console.log` in a real command. */
  print: (line: string) => void;
}

/** Tails `queue`'s failures until the returned client is closed. */
function tailFailures(options: TailOptions): JobsLive {
  const live = connectJobsLive({
    url: options.url,
    encryptor: createEncryptor({ publicKeys: options.publicKey }),
    createSocket: (url, protocols) =>
      new WebSocket(url, {
        protocols: [...protocols],
        headers: { authorization: `Bearer ${options.token}` },
      }),
    maxRefusedRetries: 0,
  });
  // It connects at once: its first state is "connecting".
  let state: string = live.snapshot().state;
  options.print(state);
  live.onChange((snapshot) => {
    if (snapshot.state === state) return;
    state = snapshot.state;
    options.print(snapshot.reason ? `${state}: ${snapshot.reason}` : state);
  });
  live.subscribe([jobsLiveChannels.queue(options.queue)], {
    events: ["failed"],
    onEvent: (event) =>
      options.print(`failed ${event.id}: ${event.payload.error.message}`),
    onGap: (gap) =>
      options.print(
        `some events may be missing (${gap.reason}): check the queue`,
      ),
  });
  return live;
}

title("An ops command tailing a queue's failures");

/** The token of this run: a real one comes from your identity provider. */
const TOKEN = "demo-token-not-a-real-secret";
const served = await serveJobs({
  websocket: { encryption: { decryptor } },
  authorize: (req, context) =>
    context.action !== "events.connect" ||
    req.getHeader("authorization") === `Bearer ${TOKEN}`,
});

try {
  step("Signed in: it prints each failure");
  const lines: string[] = [];
  const tail = tailFailures({
    url: served.url,
    token: TOKEN,
    publicKey: keys.publicKey,
    queue: "mail",
    print: (line) => {
      lines.push(line);
      console.log(`  $ ${line}`);
    },
  });
  await waitFor("live", () => lines.includes("live"));
  await served.held("queue/mail");
  const mail = served.jobs.queue("mail");
  await mail.add(
    "send",
    { to: "fail-ada@example.com" },
    { jobId: "m1", attempts: 1 },
  );
  await mail.add("send", { to: "grace@example.com" }, { jobId: "m2" });
  await mail.add(
    "send",
    { to: "fail-alan@example.com" },
    { jobId: "m3", attempts: 1 },
  );
  await waitFor(
    "two failures",
    () => lines.filter((line) => line.startsWith("failed")).length === 2,
  );
  checkEqual(
    "the failures, and nothing else",
    lines.filter((line) => line.startsWith("failed")),
    [
      "failed m1: The mail server refused fail-ada@example.com",
      "failed m3: The mail server refused fail-alan@example.com",
    ],
  );
  check("the proxy read no address", !served.proxy.saw("ada@example.com"));
  tail.close();
  checkEqual("closed by the command", lines.at(-1), "closed: closed");

  step("With a wrong token: refused, and it says so");
  const refusedLines: string[] = [];
  const refused = tailFailures({
    url: served.url,
    token: "not-the-token",
    publicKey: keys.publicKey,
    queue: "mail",
    print: (line) => {
      refusedLines.push(line);
      console.log(`  $ ${line}`);
    },
  });
  await waitFor("the refusal", () => refused.snapshot().state === "refused");
  checkEqual("its last line", refusedLines.at(-1), "refused: refused");
} finally {
  await served.close();
}

summary();
