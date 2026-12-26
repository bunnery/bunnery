// Purge a CDN's copies by tag. Without the CDN's settings, it only prints
// what it would purge, so you can try it before you have an account.
const { CDN, CLOUDFLARE_ZONE_ID, CLOUDFLARE_API_TOKEN } = Bun.env;
const { FASTLY_SERVICE_ID, FASTLY_API_TOKEN } = Bun.env;

// The header the CDN reads tags from.
export const tagHeader = CDN === "fastly" ? "Surrogate-Key" : "Cache-Tag";

export async function purgeByTags(tags: readonly string[]): Promise<void> {
  if (CDN === "fastly" && FASTLY_SERVICE_ID && FASTLY_API_TOKEN) {
    const url = `https://api.fastly.com/service/${FASTLY_SERVICE_ID}/purge`;
    const answer = await fetch(url, {
      method: "POST",
      headers: {
        "Fastly-Key": FASTLY_API_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ surrogate_keys: tags }),
    });
    console.log(`Fastly purge of ${tags.join(" ")}: ${answer.status}`);
  } else if (CLOUDFLARE_ZONE_ID && CLOUDFLARE_API_TOKEN) {
    const zone = CLOUDFLARE_ZONE_ID;
    const url = `https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`;
    const answer = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tags }),
    });
    console.log(`Cloudflare purge of ${tags.join(",")}: ${answer.status}`);
  } else {
    console.log(`Would purge the CDN's copies tagged ${tags.join(", ")}`);
  }
}
