import { ContractError, createReceiver } from "@kingsleyweb/bun-contract";
import { placeOrder } from "./contract";

const receive = createReceiver(placeOrder, "inbound");

for (const data of [
  { item: "bread", quantity: 2 },
  { item: "", quantity: 0 },
]) {
  const message = await receive({ data });
  if (message instanceof ContractError) {
    for (const issue of message.issues) {
      console.log("Refused:", issue.path, "-", issue.message);
    }
  } else {
    console.log("Accepted:", message.data.item);
  }
}
