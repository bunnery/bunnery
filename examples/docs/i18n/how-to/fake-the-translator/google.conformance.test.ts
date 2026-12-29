import { afterAll } from "bun:test";
import { runTranslatorConformance } from "@bunnery/i18n/testing";
import { z } from "zod";
import { googleTranslator } from "./google";

// A stand-in for Google's API on a free port: it answers each text with
// "fr: " before it, as a recorded answer would.
const Asked = z.object({ q: z.string() });
const service = Bun.serve({
  port: 0,
  async fetch(request) {
    const { q } = Asked.parse(await request.json());
    return Response.json({
      data: { translations: [{ translatedText: `fr: ${q}` }] },
    });
  },
});
afterAll(() => service.stop(true));

runTranslatorConformance(
  googleTranslator({
    apiKey: "test-key-not-a-real-one",
    endpoint: service.url.origin,
  }),
  "fr",
);
