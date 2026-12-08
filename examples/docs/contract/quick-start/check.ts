import {
  ContractError,
  createReceiver,
  createSender,
} from "@kingsleyweb/bun-contract";
import { placeOrder } from "./contract";

const receive = createReceiver(placeOrder, "inbound");
const send = createSender(placeOrder, "outbound");

// A message that follows the rules.
const good = await receive({
  data: { item: "bread", quantity: 2, deliverOn: "2026-12-24" },
});
if (!(good instanceof ContractError)) {
  // deliverOn arrives as a Date, not as text.
  const day = good.data.deliverOn.toISOString().slice(0, 10);
  console.log("Accepted:", good.data.item, "on", day);
}

// A message that breaks two of them.
const bad = await receive({
  data: { item: "", quantity: 2.5, deliverOn: "2026-12-24" },
});
if (bad instanceof ContractError) {
  for (const issue of bad.issues) {
    console.log("Refused:", issue.path, "-", issue.message);
  }
}

// What you send is checked too.
const reply = await send({ result: { orderId: "o-1" } });
console.log("Sending", JSON.stringify(reply));
