import { BunHttpAdapter } from "@bunnery/common";
import { api } from "./api";

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
