/**
 * Compile-time guarantees of `guard.sync` (#1043), with negative controls: a
 * guard over synchronous schemas is read without `await` through `.sync`,
 * while the plain call stays typed as possibly a `Promise`, since Standard
 * Schema types every `validate` as possibly async.
 *
 * Checked by `bun run check`; never run. Every `@ts-expect-error` must fire:
 * an unused one is itself an error (TS2578).
 */
import type { Received, Sent } from "../lib/model";
import { z } from "zod";
import { ContractError, createReceiver, createSender } from "../lib/guard";
import { defineTransport } from "../lib/transport";
import { broker } from "./fixtures";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
function expectType<T extends true>(): T | void {}

const orders = defineTransport({
  name: "orders",
  inbound: { parts: ["data"] },
});
const c = orders.contract({
  inbound: { data: z.object({ item: z.string() }) },
});
const receive = createReceiver(c, "inbound");

// The issue's reproduction, through `.sync`: no await, `.data` is typed.
const message = receive.sync({ data: { item: "bread" } });
expectType<
  Equal<typeof message, Received<typeof c, "inbound"> | ContractError>
>();
if (!(message instanceof ContractError)) {
  const item: string = message.data.item;
  void item;
}

// The plain call is still possibly a Promise, so it needs await there.
const called = receive({ data: { item: "bread" } });
if (!(called instanceof ContractError)) {
  // @ts-expect-error control 1: the plain call may be a Promise, which has no `data`
  void called.data;
}
const awaited = await receive({ data: { item: "bread" } });
if (!(awaited instanceof ContractError)) {
  const item: string = awaited.data.item;
  void item;
}

// `.sync` takes the guard's own input: a sender is held to the input rule.
const topics = broker.contract({
  outbound: { orders: { payload: z.object({ id: z.string() }) } },
});
const send = createSender(topics, "outbound");
expectType<
  Equal<
    ReturnType<typeof send.sync>,
    Sent<typeof topics, "outbound"> | ContractError
  >
>();
void send.sync({ topic: "orders", payload: { id: "o1" } });
// @ts-expect-error control 2: `.sync` checks its argument like the call does
void send.sync({ topic: "orders", payload: { id: 1 } });

// A receiver under "warn" hands on `unknown`, through `.sync` too.
const lenient = createReceiver(c, "inbound", { policy: "warn" }).sync({
  data: { item: "bread" },
});
expectType<Equal<typeof lenient, unknown>>();
void lenient;

// The Equal helper itself must be able to fail.
// @ts-expect-error control 3: Equal is not vacuous
expectType<Equal<typeof message, Received<typeof c, "inbound">>>();
