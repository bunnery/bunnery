import { ContractError, createReceiver } from "@bunnery/contract";
import { bookTable } from "./contract";

const receive = createReceiver(bookTable, "inbound");

function report(error: ContractError) {
  for (const { path, message } of error.issues) {
    console.log("refused:", path, "-", message);
  }
}

const good = {
  name: "ada",
  guests: 4,
  at: "2026-12-31T19:30:00.000Z",
};
const bad = { name: "", guests: 20, at: "tomorrow" };

for (const data of [good, bad]) {
  // arktype checks at once, so sync() needs no await.
  const booking = receive.sync({ data });
  if (booking instanceof ContractError) {
    report(booking);
  } else {
    const { name, at } = booking.data;
    const day = at.toISOString().slice(0, 10);
    console.log(`booked: ${name} on ${day}`);
  }
}
