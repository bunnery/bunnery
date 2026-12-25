/**
 * Compile-time checks of `connectJobsLive()`'s types, read by `bun run check`
 * (a `*.type-test.ts` is never run). Each `@ts-expect-error` is a negative
 * control: were the type too loose, the directive itself would fail.
 */
import type {
  JobsLive,
  JobsLiveEncryptor,
  JobsLiveReason,
  JobsLiveSnapshot,
  JobsLiveSocket,
  JobsLiveState,
} from "../../../lib/api/contract";
import type { Encryptor } from "@bunnery/encryption";
import { connectJobsLive, jobsLiveChannels } from "../../../lib/api/contract";

declare const encryptor: Encryptor;
declare const live: JobsLive;

/** The real encryptor fits, with no import of @bunnery/encryption in the contract. */
export const fits: JobsLiveEncryptor = encryptor;

// @ts-expect-error an object without "~channel" is not an encryptor
export const notOne: JobsLiveEncryptor = {};

/** A `WebSocket` is a `JobsLiveSocket`, so `createSocket` may return one. */
export const socket: JobsLiveSocket = new WebSocket("ws://h/ws", ["x"]);

// @ts-expect-error a socket must have readyState, send and close
export const notASocket: JobsLiveSocket = { onopen: null };

export const typed = live.subscribe([jobsLiveChannels.queue("mail")], {
  events: ["failed", "dead"],
  onEvent: (event) => {
    const type: "failed" | "dead" = event.type;
    // @ts-expect-error the filter narrows the event: "added" is not one of them
    const added: "added" = event.type;
    return [type, added];
  },
});

export const any = live.subscribe(["all"], {
  onEvent: (event) => event.kind,
});

// @ts-expect-error an unknown event type is refused
live.subscribe(["all"], { events: ["teleported"] });

export const state: JobsLiveState = live.snapshot().state;
export const reason: JobsLiveReason | null = live.snapshot().reason;

// @ts-expect-error the state is one of five words
export const wrong: JobsLiveState = "open";

export const snapshot: JobsLiveSnapshot = live.snapshot();
export const code: number | undefined = snapshot.lastClose?.code;

export const options = connectJobsLive({
  url: "wss://ops.example.com/admin/jobs-api/ws",
  encryptor,
  sealedPath: "/admin/jobs-api/ws",
  createSocket: (url, protocols) =>
    new WebSocket(url, { protocols, headers: { authorization: "Bearer t" } }),
  reconnect: { initialMs: 250 },
});

// @ts-expect-error reconnect is false or an object
connectJobsLive({ url: "ws://h/ws", reconnect: true });
