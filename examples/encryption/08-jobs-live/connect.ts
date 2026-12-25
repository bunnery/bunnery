/**
 * The jobs API's live events, encrypted, read by a program of your own with
 * `connectJobsLive({ url, encryptor })` of `@bunnery/jobs/api/contract`.
 *
 * ```bash
 * bun 08-jobs-live/connect.ts
 * ```
 *
 * - The server: `createJobsApi({ websocket: { encryption: { decryptor } } })`.
 *   Its socket then takes only the `bun-jobs.v1.encrypted` subprotocol.
 * - The client: the same `encryptor` a page uses, `createEncryptor()` with
 *   the server's public key. It offers only the encrypted subprotocol and
 *   never sends a frame in plain text.
 * - The proxy in between reads none of it: the queue's name, the job's data
 *   and its error stay sealed. The plain twin, beside it, is read in full.
 */
import type { EventWire } from "@bunnery/jobs/api/contract";
import { createEncryptor } from "@bunnery/encryption";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { decryptor, keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { serveJobs, until } from "./helpers/jobs";

title("The jobs API's live events, encrypted");

/** A queue name, and an error, that must not be readable on the way. */
const MARKER = "marker-payroll-7f3a";

for (const encrypted of [false, true]) {
  step(encrypted ? "Encrypted" : "In plain text: the control");

  const served = await serveJobs({
    websocket: encrypted ? { encryption: { decryptor } } : {},
  });
  try {
    const live = served.connect({
      url: served.url,
      ...(encrypted
        ? { encryptor: createEncryptor({ publicKeys: keys.publicKey }) }
        : {}),
    });
    await until(live, "live", (s) => s.state === "live");

    const failed: EventWire[] = [];
    live.subscribe([jobsLiveChannels.queue("mail")], {
      events: ["failed"],
      onEvent: (event) => void failed.push(event),
    });
    // The channel's name carries the marker too.
    live.subscribe([jobsLiveChannels.queue(MARKER)]);
    await served.held("queue/mail");

    await served.jobs
      .queue("mail")
      .add("send", { to: `fail-${MARKER}` }, { attempts: 1 });
    await waitFor("the failure to arrive", () => failed.length === 1);
    const [event] = failed;
    show("the event, as the client reads it", {
      type: event?.type,
      queue: event?.target,
      error: event?.type === "failed" ? event.payload.error.message : undefined,
    });
    check(
      "the client reads the error",
      event?.type === "failed" && event.payload.error.message.includes(MARKER),
    );
    show("what the proxy saw last", served.proxy.sample("client"));
    if (encrypted) {
      check("the proxy read none of it", !served.proxy.saw(MARKER));
    } else {
      check("the proxy read it all", served.proxy.saw(MARKER));
    }
    checkEqual("the client is live", live.snapshot().state, "live");
  } finally {
    await served.close();
  }
}

summary();
