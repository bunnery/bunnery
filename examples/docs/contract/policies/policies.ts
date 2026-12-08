import { ContractError, createReceiver } from "@kingsleyweb/bun-contract";
import { placeOrder } from "./contract";

const bad = {
  data: { item: "", quantity: 2, deliverOn: "2026-12-24" },
};

// "error", the default: a bad message is refused.
const strict = createReceiver(placeOrder, "inbound");
const refused = await strict(bad);
console.log("error:", refused instanceof ContractError);

// "warn": logged, then handed on as it came.
const logger = {
  warn: (message: string) => console.log("log:", message),
  error: (message: string) => console.log("log:", message),
};
const watch = createReceiver(placeOrder, "inbound", {
  policy: "warn",
  logger,
});
console.log("warn:", JSON.stringify(await watch(bad)));

// "off": nothing is checked.
const open = createReceiver(placeOrder, "inbound", {
  policy: "off",
});
console.log("off:", open.checks);

// onIssues: count the problems, whatever the policy.
let problems = 0;
const counted = createReceiver(placeOrder, "inbound", {
  onIssues: (issues) => {
    problems += issues.length;
  },
});
await counted(bad);
await counted(bad);
console.log("Problems so far:", problems);

// messages: "generic" keeps the library's words out.
const quiet = createReceiver(placeOrder, "inbound", {
  messages: "generic",
});
const answer = await quiet(bad);
if (answer instanceof ContractError) {
  console.log("generic:", answer.issues[0]?.message);
}
