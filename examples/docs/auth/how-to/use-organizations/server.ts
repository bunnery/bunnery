import type { AuthRequest } from "@bunnery/auth";
import type { BunResponse } from "@bunnery/common";
import { mountAuth, requireSession } from "@bunnery/auth";
import { roleRules } from "@bunnery/auth/authorize";
import { authorizeJobsApi } from "@bunnery/auth/authorize/jobs";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { auth } from "./auth";

const app = new BunHttpAdapter();
mountAuth(app, auth);

// Members of whichever team is active in the session.
app.get(
  "/team",
  requireSession(auth, { organization: true }),
  (req: AuthRequest<typeof auth>, res: BunResponse) => {
    res.json({ team: req.session?.activeOrganizationId });
  },
);

// The jobs admin API: Acme's owners may look and pause.
const jobs = new BunJobs({
  namespace: "my-app",
  publishEvents: true,
});
const acmeOwners = roleRules(
  { owner: ["queues.list", "queues.read", "queues.pause"] },
  { organization: { slug: "acme" } },
);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: authorizeJobsApi(auth, acmeOwners),
});
app.use(api.basePath, api.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
