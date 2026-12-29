import { expect, test } from "bun:test";
import {
  defineRuntimeAdapter,
  RUNTIME_ADAPTER_API,
} from "@bunnery/jobs/remote";
import {
  assertConformance,
  conformRemoteExecutor,
} from "@bunnery/jobs/remote/testing";
import type { FnEvent, FnResult } from "./event";
import { fromResponse, toEvent, toResponse } from "./event";
import { handler } from "./executor";

const secret = "replace-me-with-32-random-characters";
const url = "https://functions.example.com/greetings";

type Handler = (event: FnEvent) => Promise<FnResult>;

/** Plays the platform: each request reaches `fn`. */
function platform(fn: Handler) {
  return async (request: Request) =>
    toResponse(await fn(await toEvent(request)));
}

test("the adapter keeps the protocol", async () => {
  const report = await conformRemoteExecutor({
    url,
    secret,
    echoName: "echo",
    fetch: platform(handler),
  });
  assertConformance(report);
});

test("the kit fails a re-encoded body", async () => {
  // Never do this: parse the body and write it again.
  const createBroken = defineRuntimeAdapter<[FnEvent], FnResult>({
    name: "broken-runtime",
    version: "1.0.0",
    apiVersion: RUNTIME_ADAPTER_API,
    toRequest: (event) => {
      const text = new TextDecoder().decode(Uint8Array.fromBase64(event.body));
      const { method, headers } = event;
      const body = text === "" ? undefined : rewrite(text);
      const init = { method, headers, body };
      return new Request(event.url, init);
    },
    fromResponse,
  });
  const broken = createBroken({
    secret,
    handlers: { echo: (job) => job.data },
  });
  const report = await conformRemoteExecutor({
    url,
    secret,
    echoName: "echo",
    fetch: platform(broken),
  });
  const failed = report.checks
    .filter((check) => check.status === "fail")
    .map((check) => check.id);
  // The signature covers the bytes sent, so none verifies.
  expect(failed).toContain("executor.signing.accepted");
});

/** The same JSON, spaced out: other bytes. */
function rewrite(text: string): string {
  const value: unknown = JSON.parse(text);
  return JSON.stringify(value, null, 2);
}
