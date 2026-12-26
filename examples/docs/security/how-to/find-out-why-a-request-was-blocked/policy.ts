import type { SecurityPolicy } from "@bunnery/security";

export const policy: SecurityPolicy = {
  internal: false,
  lists: [
    {
      ip: "203.0.113.0/24",
      action: "block",
      reason: "scanners",
    },
  ],
  limits: [
    {
      id: "search",
      limit: 2,
      window: "1m",
      routes: ["GET /search"],
    },
  ],
  requestRules: {
    rules: [
      {
        id: "no-sqlmap",
        when: { header: "user-agent", contains: "sqlmap" },
        action: "block",
      },
    ],
  },
};
