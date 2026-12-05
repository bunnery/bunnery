import { createSecurity } from "@kingsleyweb/bun-security";

export const security = createSecurity({
  policy: {
    lists: [
      { ip: "203.0.113.0/24", action: "block" },
      { ip: "192.0.2.10", action: "allow" },
    ],
    limits: [
      {
        id: "login",
        limit: 3,
        window: "1m",
        routes: ["POST /login"],
      },
    ],
  },
});
