import { createSecurity } from "@kingsleyweb/bun-security";

export const security = createSecurity({
  policy: {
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
