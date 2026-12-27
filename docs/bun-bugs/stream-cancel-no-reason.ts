/**
 * Bun.serve: when the client leaves mid-body, a served ReadableStream's
 * cancel() is called with no reason, where later releases pass the
 * request's disconnect error.
 *
 *   bun docs/bun-bugs/stream-cancel-no-reason.ts
 *
 * Exits 1 while cancel() gets `undefined`, 0 once it gets a reason.
 */
import process from "node:process";

const cancelled = Promise.withResolvers<unknown>();
const server = Bun.serve({
  port: 0,
  fetch: () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("first"));
        },
        cancel(reason) {
          cancelled.resolve(reason);
        },
      }),
    ),
});
const response = await fetch(server.url);
const reader = response.body!.getReader();
await reader.read();
await reader.cancel();
const reason = await Promise.race([cancelled.promise, Bun.sleep(2000).then(() => "not called")]);
server.stop(true);
console.log(
  `Bun ${Bun.version}: cancel() reason:`,
  reason instanceof Error ? `${reason.name}: ${reason.message}` : reason,
);
process.exit(reason === undefined ? 1 : 0);
