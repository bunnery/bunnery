/**
 * A command that tails the playground's live jobs events, the way an ops
 * tool would, with `connectJobsLive()` of `@bunnery/jobs/api/contract`: the
 * client the jobs UI itself uses.
 *
 * ```bash
 * bun playground/index.ts                       # in one terminal
 * bun playground/live-tail.ts --cookie "<the Cookie header>" [--queue emails] [--events failed,completed]
 * bun playground/live-tail.ts --url ws://host/admin/jobs/ws --token <bearer> --public-key bxk1.…
 * ```
 *
 * The playground's API is closed until you sign in: sign in at
 * `http://localhost:4000/auth/sign-in`, then copy the `Cookie` request
 * header of any `/jobs-api` call from the browser's developer tools and pass
 * it with `--cookie`. Another jobs API takes `--token` (sent as
 * `authorization: Bearer …`) and, when its socket is encrypted, its public
 * key with `--public-key`.
 *
 * It prints one line per event and one per change of the connection's
 * state (with its reason: `reconnecting: going-away` when the API
 * restarts), and a line for each gap. Ctrl-C closes it.
 */
import type { EventName, JobsLiveOptions } from "@bunnery/jobs/api/contract";
import { createEncryptor } from "@bunnery/encryption";
import {
  connectJobsLive,
  jobsLiveChannels,
  jobsLiveUrl,
} from "@bunnery/jobs/api/contract";
import process from "node:process";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    /** The socket's address; default: read from the API's `/meta`. */
    url: { type: "string" },
    /** The API's address, for `/meta`. */
    api: { type: "string", default: "http://localhost:4000/jobs-api" },
    /** The `Cookie` header to send. */
    cookie: { type: "string" },
    /** A bearer token to send. */
    token: { type: "string" },
    /** The server's public key, for an encrypted socket. */
    "public-key": { type: "string" },
    /** A queue to tail; default: every queue. */
    queue: { type: "string" },
    /** Event types, comma-separated; default: every type. */
    events: { type: "string" },
  },
});

/** The headers each request and the upgrade carry. */
const headers: Record<string, string> = {
  ...(values.cookie ? { cookie: values.cookie } : {}),
  ...(values.token ? { authorization: `Bearer ${values.token}` } : {}),
};

/** The socket's address: given, or from `/meta`. */
async function socketUrl(): Promise<string> {
  if (values.url) return values.url;
  const response = await fetch(`${values.api}/meta`, { headers });
  if (!response.ok) {
    console.error(
      `GET ${values.api}/meta answered ${response.status}: sign in and pass --cookie, or --token`,
    );
    process.exit(1);
  }
  const meta = (await response.json()) as {
    websocket: { path: string; port: number | null } | null;
  };
  if (!meta.websocket) {
    console.error("This jobs API has no live-events socket");
    process.exit(1);
  }
  return jobsLiveUrl(meta.websocket, values.api);
}

const options: JobsLiveOptions = {
  url: await socketUrl(),
  createSocket: (url, protocols) =>
    new WebSocket(url, { protocols: [...protocols], headers }),
  ...(values["public-key"]
    ? { encryptor: createEncryptor({ publicKeys: values["public-key"] }) }
    : {}),
};
const live = connectJobsLive(options);
const time = () => new Date().toISOString().slice(11, 23);

let state: string = live.snapshot().state;
console.log(`${time()}  ${state}  ${options.url as string}`);
live.onChange((snapshot) => {
  if (snapshot.state === state) return;
  state = snapshot.state;
  console.log(
    `${time()}  ${state}${snapshot.reason ? `: ${snapshot.reason}` : ""}${snapshot.detail ? ` (${snapshot.detail})` : ""}`,
  );
});

const events = values.events?.split(",").map((type) => type.trim()) as
  EventName[] | undefined;
live.subscribe(
  [
    values.queue
      ? jobsLiveChannels.queue(values.queue)
      : jobsLiveChannels.queues,
  ],
  {
    ...(events ? { events } : {}),
    onEvent: (event) => {
      const error =
        event.type === "failed" ? `  ${event.payload.error.message}` : "";
      console.log(
        `${time()}  ${event.target}  ${event.type}  ${event.id ?? ""}${error}`,
      );
    },
    onGap: (gap) =>
      console.log(
        `${time()}  some events may be missing (${gap.reason}): read the queue again`,
      ),
    onRejected: (rejected) => {
      for (const { channel, code } of rejected)
        console.log(`${time()}  refused ${channel}: ${code}`);
    },
  },
);

process.on("SIGINT", () => {
  live.close();
  process.exit(0);
});
