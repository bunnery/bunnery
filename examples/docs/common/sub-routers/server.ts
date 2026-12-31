import { BunHttpAdapter } from "@bunnery/common";
import { admin } from "./admin";
import { users } from "./users";

const app = new BunHttpAdapter();

app.use("/users/:id", users);
app.use("/admin", admin);

app.get("/", (req, res) => {
  res.send("Shop API");
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
