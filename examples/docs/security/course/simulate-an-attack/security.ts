import { createSecurity } from "@kingsleyweb/bun-security";

// What the login form sends.
interface Login {
  username: string;
}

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
      {
        id: "login-account",
        limit: 5,
        window: "15m",
        key: "username",
        routes: ["POST /login"],
      },
      // New, and not trusted yet: counted, never refused.
      {
        id: "pages",
        limit: 5,
        window: "1m",
        mode: "dryRun",
      },
    ],
    countedRules: [
      {
        id: "wrong-password",
        event: "auth.failure",
        threshold: 3,
        window: "15m",
        duration: "1h",
      },
    ],
  },
  // Which account a login is for: read from its body.
  identify: async (request) => {
    if (request.method !== "POST") return undefined;
    const login = (await request.clone().json()) as Login;
    return { username: login.username };
  },
  // Log what a rule in dry run would have done.
  onDecision: (decision) => {
    for (const hit of decision.hits) {
      if (hit.wouldHaveBeen) {
        const who = decision.subject.ip;
        const what = `${hit.rule} would ${hit.wouldHaveBeen}`;
        console.log(`${what} ${who}`);
      }
    }
  },
});
