import { createSecurity } from "@bunnery/security";
import { connectAgent } from "@bunnery/security/agent";
import { withSecurity } from "@bunnery/security/serve";

const publicKey = await Bun.file("bundle-key.pem").text();
const hello = () => new Response("Hello from the shop");

// One server of the shop service, with its own agent.
export async function startServer(
  agent: string,
  secret: string,
  url = "http://127.0.0.1:4000/security-api",
) {
  const security = createSecurity({
    policy: {},
    secret: "replace-me-with-32-random-characters",
    logger: () => {},
  });
  const connection = connectAgent({
    url,
    service: "shop",
    agent,
    secret,
    publicKeys: { "bundles-1": publicKey },
    security,
    // The last policy it took, for a restart.
    stateFile: `${agent}.json`,
    logger: () => {},
  });
  await connection.ready;
  await connection.sync();
  const trustProxy = "loopback";
  const fetch = withSecurity(security, hello, { trustProxy });
  const server = Bun.serve({ port: 0, fetch });

  const version = () => connection.status().bundle?.version;
  async function stop() {
    await server.stop();
    await connection.close();
    security.close();
  }
  return { url: server.url, version, stop };
}
