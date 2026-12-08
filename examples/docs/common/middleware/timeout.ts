import { BunHttpAdapter } from "@bunnery/common";

// A request may wait at most 5 seconds.
const app = new BunHttpAdapter(5000);

await app.listen(3000);
