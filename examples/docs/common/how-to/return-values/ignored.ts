import { BunHttpAdapter, createLogger } from "@bunnery/common";

// Prints each log record's level and message, and no more.
const logger = createLogger({
  sink: (event) => console.log(event.level, event.message),
});

// A request may wait one second for an answer, then fails.
const app = new BunHttpAdapter(1000, { logger });

app.get("/hello", () => {
  return { hello: "world" };
});

const response = await app.fetch("/hello");
console.log("GET /hello:", response.status);
