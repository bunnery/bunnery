import type { ErrorRequestHandler } from "express";
import cors from "cors";
import express from "express";
import { users } from "./before-users";

const app = express();

app.use(express.json());
app.use(cors({ origin: "https://shop.example.com" }));

app.use((req, res, next) => {
  res.set("X-Powered-By", "my-shop");
  next();
});

app.use("/api/users", users);

app.use(((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "internal" });
}) satisfies ErrorRequestHandler);

app.listen(3000, () => {
  console.log("Listening on http://127.0.0.1:3000");
});
