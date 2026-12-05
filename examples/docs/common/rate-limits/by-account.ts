import { BunHttpAdapter, throttle } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();

const loginLimit = throttle({
  limits: {
    // 10 tries a minute for each account, from anywhere.
    account: {
      limit: 10,
      window: "1m",
      key: (req) => {
        const { email } = (req.body ?? {}) as { email?: string };
        return `account:${email ?? "none"}`;
      },
    },
    // 30 tries a minute from each address, for any account.
    address: { limit: 30, window: "1m" },
  },
});

app.post("/login", loginLimit, (req, res) => {
  res.send("Welcome!");
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
