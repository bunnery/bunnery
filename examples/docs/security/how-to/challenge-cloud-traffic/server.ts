import { createSecurity } from "@bunnery/security";
import { challenges, powChallenge } from "@bunnery/security/challenge";
import { ipIntel, rangeFeed } from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";

// AWS publishes its ranges here; others do the same.
const aws = new URL("https://ip-ranges.amazonaws.com");
aws.pathname = "/ip-ranges.json";
const secret = "replace-me-with-32-random-characters";

// Its addresses go in the class "hosting".
const cloud = rangeFeed({
  id: "aws",
  class: "hosting",
  url: Bun.env.CLOUD_RANGES_URL ?? aws.href,
  format: "json",
  interval: "1d",
});
const intel = await ipIntel({ feeds: [cloud] });
await intel.refresh();
intel.start();

const fromCloud = { class: { equals: "hosting" } };
const posting = { method: { equals: "POST" } };

const security = createSecurity({
  policy: {
    requestRules: {
      rules: [
        {
          id: "cloud-posts",
          when: { all: [fromCloud, posting] },
          action: "challenge",
        },
      ],
    },
  },
  intel,
  challenge: challenges({
    provider: powChallenge({ secret }),
    secret,
  }),
});

const thanks = () => new Response("Thanks!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, thanks, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
