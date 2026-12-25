/**
 * Somebody on the way changes one message of an encrypted jobs socket. The
 * connection ends with `4700`, and the client connects again, with new keys,
 * and resumes after the last event it read.
 *
 * ```bash
 * bun 08-jobs-live/tampering.ts
 * ```
 *
 * - **A changed message never reaches your handlers.** Whichever side finds
 *   it, the server (a message to it) or the client (a message to it), the
 *   connection ends, as `4700` with the reason `ENCRYPTION_FAILED`. The
 *   client's `reason` is `encryption-broken`.
 * - **Nothing is lost**: the client resumes after the last event it saw,
 *   and the server replays what happened meanwhile from its buffer.
 * - **When the server cannot replay** (`replay: false` here, or a buffer
 *   that has moved on), the client says so with a `gap`: read the state
 *   again over HTTP.
 */
import type { EventWire, JobsApiGapMessage } from "@bunnery/jobs/api/contract";
import { createEncryptor } from "@bunnery/encryption";
import {
  JOBS_API_WS_CLOSE,
  jobsLiveChannels,
} from "@bunnery/jobs/api/contract";
import { decryptor, keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { serveJobs, until } from "./helpers/jobs";

title("The jobs API's encrypted socket: a changed message");

for (const to of ["server", "client"] as const) {
  step(`A message to the ${to}, changed on the way`);

  const served = await serveJobs({ websocket: { encryption: { decryptor } } });
  try {
    const live = served.connect({
      url: served.url,
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    });
    const added: string[] = [];
    live.subscribe([jobsLiveChannels.queue("mail")], {
      events: ["added"],
      onEvent: (event: EventWire) => void added.push(event.id ?? ""),
    });
    await served.held("queue/mail");
    const queue = served.jobs.queue("mail");
    await queue.add("send", { to: "a" }, { jobId: "first" });
    await waitFor("the first event", () => added.includes("first"));
    const session = live.sessionId;

    served.proxy.tamperNext(to);
    if (to === "server") {
      // The client's next message is a subscribe: that one is changed.
      live.subscribe([jobsLiveChannels.queue("reports")]);
    } else {
      // The server's next message is the next event: that one is changed.
      await queue.add("send", { to: "b" }, { jobId: "second" });
    }
    const broken = await until(
      live,
      "the 4700",
      (s) => s.lastClose?.code === JOBS_API_WS_CLOSE.ENCRYPTION_BROKEN,
    );
    show("snapshot", broken);
    checkEqual("the reason", broken.reason, "encryption-broken");
    checkEqual(
      "the close's reason",
      broken.lastClose?.reason,
      "ENCRYPTION_FAILED",
    );

    await until(live, "live again", (s) => s.state === "live");
    check("on a new connection", live.sessionId !== session);
    await served.held("queue/mail", 2);
    if (to === "server") {
      await queue.add("send", { to: "b" }, { jobId: "second" });
    }
    await queue.add("send", { to: "c" }, { jobId: "third" });
    await waitFor("every event", () => added.includes("third"));
    checkEqual("each event once, none lost", added, [
      "first",
      "second",
      "third",
    ]);
    check("and the proxy read none of it", !served.proxy.saw('"type":"event"'));
  } finally {
    await served.close();
  }
}

step("A server that keeps nothing to replay: the client reports a gap");
{
  const served = await serveJobs({
    websocket: { encryption: { decryptor }, replay: false },
  });
  try {
    const live = served.connect({
      url: served.url,
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    });
    const gaps: JobsApiGapMessage[] = [];
    const added: string[] = [];
    live.subscribe([jobsLiveChannels.queue("mail")], {
      events: ["added"],
      onEvent: (event) => void added.push(event.id ?? ""),
      onGap: (gap) => void gaps.push(gap),
    });
    await served.held("queue/mail");
    const queue = served.jobs.queue("mail");
    await queue.add("send", { to: "a" }, { jobId: "first" });
    await waitFor("the first event", () => added.includes("first"));
    served.proxy.tamperNext("client");
    await queue.add("send", { to: "b" }, { jobId: "second" });
    await until(
      live,
      "live again",
      (s) => s.lastClose !== null && s.state === "live",
    );
    await waitFor("the gap", () => gaps.length > 0);
    show("the gap", gaps[0]);
    checkEqual("its reason", gaps[0]?.reason, "resume-expired");
    check(
      "the changed event is not delivered",
      !added.includes("second"),
      added,
    );
  } finally {
    await served.close();
  }
}

summary();
