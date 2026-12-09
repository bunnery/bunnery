import { BunHttpAdapter } from "@bunnery/common";
import { paths } from "./paths";
import { todos } from "./todos";

export const app = new BunHttpAdapter();
app.use(paths);
app.use(todos.mount, todos.router);
