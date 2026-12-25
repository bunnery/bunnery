/**
 * Compile-time checks of `connectJobsLive()`'s types, read by `bun run check`
 * (a `*.type-test.ts` is never run). Each `@ts-expect-error` is a negative
 * control: were the type too loose, the directive itself would fail.
 */
import type {
  JobsLive,
  JobsLiveEncryptor,
  JobsLiveEventsOptions,
  JobsLiveItem,
  JobsLivePosition,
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

export const ready: Promise<void> = typed.ready;
// @ts-expect-error ready resolves to nothing, not the rejections
export const readyValue: Promise<readonly unknown[]> = typed.ready;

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

/** An encryptor typed by another package's view of the socket, whose handlers take any event, fits too. */
interface OtherViewSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly send: (data: string) => void;
  readonly close: (code?: number, reason?: string) => void;
  onopen: ((event: never) => unknown) | null;
  onmessage: ((event: never) => unknown) | null;
  onclose: ((event: never) => unknown) | null;
}
declare const otherView: {
  readonly "~channel": () => Promise<
    (url: string, protocols: readonly string[]) => OtherViewSocket
  >;
};
export const otherFits: JobsLiveEncryptor = otherView;

declare const noSend: {
  readonly "~channel": () => Promise<
    (url: string, protocols: readonly string[]) => Omit<OtherViewSocket, "send">
  >;
};
// @ts-expect-error a socket that cannot send is not one
export const noSendFits: JobsLiveEncryptor = noSend;

/** `events()` narrows each item by `kind`, and an event by the types asked for. */
export async function iterate(): Promise<void> {
  for await (const item of live.events([jobsLiveChannels.queues], {
    events: ["failed"],
    maxBuffered: 100,
    signal: AbortSignal.timeout(1000),
  })) {
    if (item.kind === "event") {
      const message: string = item.event.payload.error.message;
      void message;
    } else {
      const reason:
        | "slow-consumer"
        | "resume-expired"
        | "epoch-changed"
        | "coalesced"
        | "queue-discovered" = item.gap.reason;
      void reason;
      // @ts-expect-error a gap carries no event
      void item.event;
    }
  }
  for await (const item of live.events([jobsLiveChannels.queues])) {
    if (item.kind === "event" && item.event.type === "completed") {
      // @ts-expect-error a completed event has no error
      void item.event.payload.error;
    }
  }
}

// @ts-expect-error not an event type
live.events([jobsLiveChannels.queues], { events: ["finished"] });

// @ts-expect-error maxBuffered is a number
export const badBuffer: JobsLiveEventsOptions = { maxBuffered: "10" };

/** An item for one type only. */
export const failedOnly: JobsLiveItem<"failed">["kind"] = "gap";

/** `position()` is undefined before the first hello; `resumeFrom` takes what it gives. */
const position: JobsLivePosition | undefined = live.position();
// @ts-expect-error may be undefined
export const seq: number = live.position().seq;
if (position) connectJobsLive({ url: "ws://h/ws", resumeFrom: position });
connectJobsLive({ url: "ws://h/ws", resumeFrom: { epoch: "e1", seq: 4 } });
// @ts-expect-error seq is a number
connectJobsLive({ url: "ws://h/ws", resumeFrom: { epoch: "e1", seq: "4" } });
