import { llmTranslator } from "@bunnery/i18n/llm";

/** The answer of a chat API that takes and gives JSON. */
interface ModelAnswer {
  text: string;
}

export const translate = llmTranslator({
  name: "my-model",
  complete: async (prompt, { signal }) => {
    const response = await fetch(Bun.env.MODEL_URL!, {
      method: "POST",
      headers: {
        authorization: `Bearer ${Bun.env.MODEL_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ prompt }),
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      const refused = new Error(`model API answered ${response.status}`);
      throw Object.assign(refused, { retryable: false });
    }
    const answer = (await response.json()) as ModelAnswer;
    return answer.text;
  },
});
