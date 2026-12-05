import { createSecurity } from "@kingsleyweb/bun-security";
import type { SecurityPolicy } from "@kingsleyweb/bun-security";
import {
  analyticsHook,
  analyticsSignalHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@kingsleyweb/bun-security/analytics";

// What the login form sends.
interface Login {
  username: string;
}

// The rules. setup.ts publishes them on the control plane.
export const policy: SecurityPolicy = {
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
};

// What the guard saw, kept for the dashboard.
const service = "my-app";
export const recorder = createAnalyticsRecorder({ service });
export const ring = createEventRing({ service, recorder });

export const security = createSecurity({
  policy,
  // Which account a login is for: read from its body.
  identify: async (request) => {
    if (request.method !== "POST") return undefined;
    const login = (await request.clone().json()) as Login;
    return { username: login.username };
  },
  onDecision: analyticsHook({
    recorder,
    ring,
    redactor: createRedactor(),
  }),
  onSignal: analyticsSignalHook({ recorder }),
});
