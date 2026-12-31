import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Body = z.object({ phone: z.string() });

const isSendCode = (request: Request) =>
  new URL(request.url).pathname === "/send-code";

const security = createSecurity({
  policy: {
    limits: [
      // Replaces the preset of the same id, 100 an hour,
      // to show it in a few requests.
      {
        id: "otp.prefix",
        limit: 5,
        window: "1h",
        key: "destinationPrefix",
        profile: "otp",
      },
    ],
  },
  // The number the code goes to.
  identify: async (request) => {
    if (!isSendCode(request)) return undefined;
    const copy = request.clone();
    const { phone } = Body.parse(await copy.json());
    return { destination: phone };
  },
  secret: Bun.env.SECURITY_SECRET,
});

async function app(request: Request) {
  const { phone } = Body.parse(await request.json());
  // Your SMS provider sends the code here.
  return new Response(`Code sent to ${phone}\n`);
}

const options = {
  trustProxy: "loopback",
  profile: (request: Request) => {
    return isSendCode(request) ? "otp" : undefined;
  },
} as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, options),
});

console.log(`Listening on ${server.url}`);
