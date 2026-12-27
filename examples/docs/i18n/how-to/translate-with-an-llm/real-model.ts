import { llmTranslator } from "@bunnery/i18n/llm";
import { z } from "zod";

/** The answer of a chat API that takes and gives JSON. */
const ModelAnswer = z.object({ text: z.string() });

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
    const answer = ModelAnswer.parse(await response.json());
    return answer.text;
  },
});
