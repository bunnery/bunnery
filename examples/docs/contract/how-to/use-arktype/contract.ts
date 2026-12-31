import { defineTransport } from "@bunnery/contract";
import { type } from "arktype";

const bookings = defineTransport({
  name: "bookings",
  inbound: { parts: ["data"] },
});

export const bookTable = bookings.contract({
  inbound: {
    data: type({
      name: "string > 0",
      guests: "1 <= number.integer <= 12",
      // Sent as text, handed on as a Date.
      at: "string.date.iso.parse",
      "note?": "string <= 200",
    }),
  },
});
