import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { securityMiddleware } from "@bunnery/security/http";

// Your API, given the reports service's certificates:
// each one's thumbprint, `x5t#S256:` and 43 characters.
export function makeApp(certificates: string[]) {
  const security = createSecurity<BunRequest>({
    policy: {
      // Three requests a minute for each address.
      limits: [{ id: "per-ip", limit: 3, window: "1m" }],
      serviceIdentity: {
        services: [{ id: "reports", certificate: certificates }],
      },
    },
    logger: () => {},
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(securityMiddleware(security, { router: app }));
  const numbers = "Here are the numbers";
  app.get("/numbers", (_req, res) => res.send(numbers));
  return app;
}
