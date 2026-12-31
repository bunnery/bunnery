import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const SignUp = z.object({
  name: z.string().max(12),
  email: z.email(),
  age: z.number().min(13),
  plan: z.enum(["free", "pro"]),
});

const app = new BunHttpAdapter();

app.post(
  "/sign-up",
  validate({ body: SignUp }, { onFailure: "respond" }),
  (req, res) => {
    res.status(201).json({ welcome: req.body.name });
  },
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
