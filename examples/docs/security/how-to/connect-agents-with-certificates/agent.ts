import { withRoots } from "@bunnery/common/mtls";
import { createSecurity } from "@bunnery/security";
import { connectAgent } from "@bunnery/security/agent";
import { certs } from "./certs-file";

const url = "https://localhost:4000/security-api";
const publicKey = await Bun.file("bundle-key.pem").text();

// Starts the shop's agent with `secret`, presenting `tls`,
// and answers what it took: a policy version, or an error.
// Each try keeps its own state file, so none starts from
// the policy another took.
export async function tryAgent(
  name: string,
  secret: string,
  tls: { cert?: string; key?: string },
) {
  const security = createSecurity({
    policy: {},
    secret: "replace-me-with-32-random-characters",
    logger: () => {},
  });
  const agent = connectAgent({
    url,
    service: "shop",
    agent: "shop-1",
    secret,
    publicKeys: { "bundles-1": publicKey },
    security,
    stateFile: `${name}.json`,
    // Trust the fleet's authority beside the public ones.
    tls: { ca: withRoots(certs.ca), ...tls },
    logger: () => {},
  });
  await agent.ready;
  await agent.sync().catch(() => {});
  const { bundle, lastError } = agent.status();
  await agent.close();
  security.close();
  if (bundle) return `took policy version ${bundle.version}`;
  // Such as "GET /agent/bundle answered 401".
  const refused = lastError?.endsWith("answered 401");
  return refused ? "refused, 401" : lastError;
}
