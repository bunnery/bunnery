import type { MachineTranslator, TranslateRequest } from "@bunnery/i18n";

// A stand-in that marks the English instead of translating
// it. In your app, use the DeepL or LLM translator from
// @bunnery/i18n/deepl or @bunnery/i18n/llm.
function mark(request: TranslateRequest): string {
  return `[${request.lang}] ${request.enValue}`;
}

export const translator: MachineTranslator = {
  name: "stand-in",
  translate: (request) => Promise.resolve(mark(request)),
  translateMany: (requests) => {
    const lang = requests[0]?.lang ?? "?";
    console.log(`Translating ${requests.length} messages to ${lang}`);
    return Promise.resolve(requests.map(mark));
  },
};
