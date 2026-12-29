import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, validate } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import {
  installSecurity,
  securityProfile,
  uniformAuthResponse,
} from "@bunnery/security/http";
import { z } from "zod";

const Login = z.object({
  username: z.string(),
  password: z.string(),
});

// A stand-in for your accounts table.
const passwords = new Map([["ada", "correct horse"]]);

const security = createSecurity<BunRequest>({
  secret: "replace-me-with-32-random-characters",
  policy: {},
  // Who is being tried, so guesses are counted per name.
  identify: (req) => {
    const login = Login.safeParse(req.body);
    if (!login.success) return undefined;
    return { username: login.data.username };
  },
});

export const app = new BunHttpAdapter();
await installSecurity(app, security);

app.post(
  "/login",
  securityProfile("login"),
  uniformAuthResponse(),
  validate({ body: Login }),
  (req, res) => {
    const { username, password } = req.body;
    const known = passwords.get(username);
    // Two different answers, as many apps give.
    if (known === undefined) {
      return res.status(404).send("No such account");
    }
    if (known !== password) {
      return res.status(401).send("Wrong password");
    }
    return res.send("Welcome!");
  },
);
