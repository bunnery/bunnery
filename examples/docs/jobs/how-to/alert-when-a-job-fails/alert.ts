import process from "node:process";

// Slack's incoming webhooks take { text }; so do many others.
const url = process.env.ALERT_WEBHOOK_URL ?? "http://127.0.0.1:3000/alerts";

export async function sendAlert(text: string): Promise<number> {
  const answer = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(5_000),
  });
  return answer.status;
}
