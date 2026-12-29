import { BunHttpAdapter } from "@bunnery/common";
import { docsUi } from "@bunnery/ui/docs";
import { orderEvents } from "./events.asyncapi";

const app = new BunHttpAdapter();

// A thunk: the viewer fetches it from /events-docs/document.json.
const docs = docsUi({
  document: () => orderEvents,
  basePath: "/events-docs",
  title: "Order events",
});
app.use(docs.basePath, docs.router);

await app.listen(3000);
console.log(`Event docs at ${app.url}/events-docs`);
