/**
 * A fake of DeepL's `POST /v2/translate` on a local port, for the adapter's
 * tests: it upper-cases the text outside elements and entities (so markup
 * comes back as sent), prefixes each translation with the target language,
 * and records every request. No request leaves the machine.
 */

/** One request the fake received. */
export interface SeenRequest {
  /** The `Authorization` header. */
  readonly authorization: string | null;
  /** The URL's path. */
  readonly path: string;
  /** The JSON body. */
  readonly body: Record<string, unknown> & { text: string[] };
}

/** What the fake answers instead of a translation, once. */
export interface Planted {
  /** The status. */
  readonly status: number;
  /** The JSON body. */
  readonly body: unknown;
  /** Extra headers. */
  readonly headers?: Record<string, string>;
}

/** The fake's translation of one XML text into `target`. */
export function fakeTranslation(xml: string, target: string): string {
  const parts = xml.split(/(<[^>]*>|&[^;]+;)/);
  const out = parts
    .map((part, at) => (at % 2 === 0 ? part.toUpperCase() : part))
    .join("");
  return `${target}: ${out}`;
}

/** Starts the fake. */
export function startFakeDeepl(): {
  url: string;
  seen: SeenRequest[];
  plant: (answer: Planted) => void;
  /** Forgets what was seen and every answer still planted. */
  reset: () => void;
  stop: () => void;
} {
  const seen: SeenRequest[] = [];
  const planted: Planted[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as SeenRequest["body"];
      seen.push({
        authorization: request.headers.get("authorization"),
        path: new URL(request.url).pathname,
        body,
      });
      const answer = planted.shift();
      if (answer !== undefined) {
        return Response.json(answer.body, {
          status: answer.status,
          headers: answer.headers,
        });
      }
      const target = String(body.target_lang);
      return Response.json({
        translations: body.text.map((text) => ({
          detected_source_language: "EN",
          text: fakeTranslation(text, target),
        })),
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    plant: (answer) => planted.push(answer),
    reset: () => {
      seen.length = 0;
      planted.length = 0;
    },
    stop: () => void server.stop(true),
  };
}
