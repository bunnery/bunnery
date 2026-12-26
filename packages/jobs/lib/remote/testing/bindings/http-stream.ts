import type { ReadStream } from "../client";
import type {
  ConformanceBinding,
  ConformanceContext,
  ExecutorCheck,
} from "../run";
import { REMOTE_HEADERS } from "../../constants";
import {
  NDJSON_CONTENT_TYPE,
  REATTACH_QUERY,
  reattachSignedBase,
  SSE_CONTENT_TYPE,
  STREAM_ACCEPT,
} from "../../protocol/http-stream";
import { signEnvelope } from "../../signing";
import { invokeEnvelope, invokeJob, post, read, readStream } from "../client";
import { expectThat } from "../run";

/**
 * The `http-stream` binding's checks, for an executor whose handshake lists
 * `progress-stream`: the streamed answer's headers, its opening comment, its
 * frames (each MAC'd, in sequence, ending in `close COMPLETE`), NDJSON, and
 * the signed re-attach.
 */

/** The note under which the SSE stream's invoke and frames are kept. */
const STREAMED = "http-stream.streamed";

/** What the first streamed invoke left for the checks after it. */
interface Streamed {
  /** The invoke's id: the stream's `sid`. */
  readonly id: string;
  /** The answer, read whole. */
  readonly stream: ReadStream;
}

/** Sends a streamed invoke of one echo job, asking with `accept`. */
async function streamedInvoke(
  context: ConformanceContext,
  accept: string,
): Promise<Streamed> {
  const envelope = invokeEnvelope(context.client, [
    invokeJob(context.client, context.echoName, { streamed: true }),
  ]);
  const id = envelope.id as string;
  const response = await context.client.send(
    await post(context.client, envelope, { headers: { accept } }),
  );
  return { id, stream: await readStream(context.client, response, id) };
}

/** A signed re-attach `GET` of stream `sid` after `last`, signed for `signedLast`. */
async function reattach(
  context: ConformanceContext,
  sid: string,
  last: string,
  signedLast = last,
): Promise<Response> {
  const id = context.client.id("ra");
  const url = new URL(context.client.url);
  url.searchParams.set(REATTACH_QUERY, sid);
  return await context.client.send(
    new Request(url.href, {
      headers: {
        accept: STREAM_ACCEPT,
        "last-event-id": last,
        [REMOTE_HEADERS.id]: id,
        [REMOTE_HEADERS.signature]: await signEnvelope(
          reattachSignedBase(sid, signedLast, id),
          { direction: "request", secret: context.client.secret },
        ),
      },
    }),
  );
}

const ANSWERS = "http-stream.stream.answers";

/** The checks, in order. */
const checks: ExecutorCheck[] = [
  {
    id: ANSWERS,
    level: "must",
    after: ["executor.invoke.completed"],
    feature: "progress-stream",
    async run(context) {
      const streamed = await streamedInvoke(context, STREAM_ACCEPT);
      const { stream } = streamed;
      expectThat(
        stream.status === 200,
        () =>
          `a streamed invoke answered HTTP ${stream.status}: ${stream.text.slice(0, 200)}`,
      );
      const type = stream.headers.get("content-type") ?? "";
      expectThat(
        type.startsWith(SSE_CONTENT_TYPE),
        `asked for SSE first, the answer is ${JSON.stringify(type)}`,
      );
      expectThat(
        stream.headers.get(REMOTE_HEADERS.id) === streamed.id,
        "the stream's bun-jobs-id is not the invoke's",
      );
      expectThat(
        stream.headers.get(REMOTE_HEADERS.signature) === null,
        "the stream carries a bun-jobs-signature: each frame is MAC'd instead",
      );
      context.notes.set(STREAMED, streamed);
    },
  },
  {
    id: "http-stream.stream.open-comment",
    level: "must",
    after: [ANSWERS],
    run(context) {
      const { stream } = context.notes.get(STREAMED) as Streamed;
      expectThat(
        stream.text.startsWith(": open"),
        () =>
          `the stream begins ${JSON.stringify(stream.text.slice(0, 20))}, not the ": open" comment`,
      );
    },
  },
  {
    id: "http-stream.stream.frames",
    level: "must",
    after: [ANSWERS],
    run(context) {
      const { stream } = context.notes.get(STREAMED) as Streamed;
      expectThat(
        stream.refused.length === 0,
        () => `frames that do not verify: ${stream.refused.join("; ")}`,
      );
      const { frames } = stream;
      expectThat(
        frames.length >= 3,
        () =>
          `${frames.length} frames: expected accepted, the outcome and close`,
      );
      frames.forEach((frame, index) => {
        expectThat(
          frame.seq === index + 1,
          () => `frame ${index + 1} has seq ${frame.seq}`,
        );
        expectThat(
          frame.eventId === String(frame.seq),
          () => `frame ${frame.seq}'s event id is ${String(frame.eventId)}`,
        );
        expectThat(
          frame.event === frame.message.op,
          () =>
            `frame ${frame.seq}'s event is ${String(frame.event)}, its op ${frame.message.op}`,
        );
      });
      const ops = frames.map((frame) => frame.message.op);
      expectThat(
        ops[0] === "accepted",
        () => `the first frame is ${ops[0]}, not accepted`,
      );
      expectThat(
        ops.includes("result"),
        () => `no result frame: ${ops.join(", ")}`,
      );
      const last = frames.at(-1)!.message;
      expectThat(
        last.op === "close" && last.code === "COMPLETE",
        () =>
          `the stream ends with ${JSON.stringify(last)}, not close COMPLETE`,
      );
      return ops.join(", ");
    },
  },
  {
    id: "http-stream.stream.no-buffering-headers",
    level: "should",
    after: [ANSWERS],
    run(context) {
      const { stream } = context.notes.get(STREAMED) as Streamed;
      const cache = stream.headers.get("cache-control") ?? "";
      expectThat(
        cache.includes("no-transform"),
        `cache-control is ${JSON.stringify(cache)}, without no-transform`,
      );
      expectThat(
        stream.headers.get("x-accel-buffering") === "no",
        "x-accel-buffering is not no",
      );
    },
  },
  {
    id: "http-stream.stream.ndjson",
    level: "should",
    after: [ANSWERS],
    async run(context) {
      const { stream } = await streamedInvoke(context, NDJSON_CONTENT_TYPE);
      const type = stream.headers.get("content-type") ?? "";
      expectThat(
        type.startsWith(NDJSON_CONTENT_TYPE),
        `asked for NDJSON, the answer is ${JSON.stringify(type)}`,
      );
      expectThat(
        stream.refused.length === 0,
        () => `frames that do not verify: ${stream.refused.join("; ")}`,
      );
      expectThat(
        stream.frames.at(-1)?.message.op === "close",
        "the NDJSON stream does not end with close",
      );
    },
  },
  {
    id: "http-stream.reattach.after",
    level: "should",
    after: ["http-stream.stream.frames"],
    feature: "stream-resume",
    async run(context) {
      const { id, stream } = context.notes.get(STREAMED) as Streamed;
      const response = await reattach(context, id, "1");
      const again = await readStream(context.client, response, id);
      expectThat(
        again.status === 200,
        () =>
          `a re-attach after frame 1 answered HTTP ${again.status}: ${again.text.slice(0, 200)}`,
      );
      expectThat(
        again.refused.length === 0,
        () => `re-sent frames that do not verify: ${again.refused.join("; ")}`,
      );
      expectThat(
        JSON.stringify(again.frames.map((frame) => frame.seq)) ===
          JSON.stringify(stream.frames.slice(1).map((frame) => frame.seq)),
        () =>
          `re-sent seqs ${again.frames.map((frame) => frame.seq).join(",")}, expected ${stream.frames
            .slice(1)
            .map((frame) => frame.seq)
            .join(",")}`,
      );
    },
  },
  {
    id: "http-stream.reattach.changed",
    level: "must",
    after: [ANSWERS],
    feature: "stream-resume",
    async run(context) {
      const { id } = context.notes.get(STREAMED) as Streamed;
      const answer = await read(
        context.client,
        await reattach(context, id, "0", "1"),
      );
      expectThat(
        answer.status === 401 &&
          (answer.body as { code?: string } | undefined)?.code ===
            "SIGNATURE_INVALID",
        () =>
          `a re-attach whose last-event-id was changed on the way answered HTTP ${answer.status} ${answer.text.slice(0, 200)}, not 401 SIGNATURE_INVALID`,
      );
    },
  },
  {
    id: "http-stream.reattach.unknown",
    level: "should",
    after: [ANSWERS],
    feature: "stream-resume",
    async run(context) {
      const answer = await read(
        context.client,
        await reattach(context, context.client.id("inv"), "0"),
      );
      expectThat(
        answer.status === 404 &&
          (answer.body as { code?: string } | undefined)?.code ===
            "ATTEMPT_UNKNOWN",
        () =>
          `a re-attach of a stream never sent answered HTTP ${answer.status} ${answer.text.slice(0, 200)}, not 404 ATTEMPT_UNKNOWN`,
      );
    },
  },
];

/** The `http-stream` binding. */
export const httpStreamBinding: ConformanceBinding = {
  binding: "http-stream",
  checks,
};
