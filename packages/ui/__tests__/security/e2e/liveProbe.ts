/**
 * The live stream as the page sees it, for the e2e tests that follow it
 * (#956, #963): a script added before the app's own, recording each `/live`
 * request and the last event id its streams delivered.
 */

/**
 * Page-side, before the app's own scripts: a mark the page keeps only while
 * it is the same document (a page restored from the cache keeps it; a fresh
 * load starts over), each live request's topics and `Last-Event-ID`, and
 * the last event id the streams delivered (read from a copy of each body).
 */
export const LIVE_PROBE = `
window.__kept = Math.random();
window.__lives = [];
window.__lastId = "";
const send = window.fetch;
window.fetch = (input, init = {}) => {
  const url = String(input);
  if (!url.includes("/live")) return send(input, init);
  window.__lives.push({
    topics: new URL(url, location.href).searchParams.getAll("topics").join(","),
    id: new Headers(init.headers).get("last-event-id"),
  });
  return send(input, init).then((response) => {
    if (response.body === null) return response;
    const [mine, copy] = response.body.tee();
    const reader = copy.getReader();
    const decoder = new TextDecoder();
    let text = "";
    void (async () => {
      for (;;) {
        const chunk = await reader.read().catch(() => ({ done: true }));
        if (chunk.done) return;
        text += decoder.decode(chunk.value, { stream: true });
        for (const match of text.matchAll(/^id: ?(.*)$/gm)) window.__lastId = match[1];
        text = text.slice(text.lastIndexOf("\\n\\n") + 1);
      }
    })();
    return new Response(mine, { status: response.status, headers: response.headers });
  });
};
`;

/** One live request the page made. */
export interface LiveRequest {
  /** Its topics, comma-joined. */
  topics: string;
  /** Its `Last-Event-ID`, or `null` without one. */
  id: string | null;
}
