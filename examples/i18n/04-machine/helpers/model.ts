/**
 * A stand-in for a language model, so the examples call no real one. It
 * reads the messages out of the prompt and answers the way a model is asked
 * to: a JSON array of strings, here inside a code fence with a sentence
 * around it. Each translation is the English with the language's tag before
 * it, so an example can see what was translated.
 */

/** How the stand-in answers. */
export type ModelMode = "fenced" | "no-array" | "short";

/** A `complete` function for `llmTranslator`, answering as `mode` says. */
export function standInModel(
  lang: string,
  mode: () => ModelMode = () => "fenced",
) {
  const prompts: string[] = [];
  const complete = async (
    prompt: string,
    { signal }: { readonly signal: AbortSignal },
  ): Promise<string> => {
    signal.throwIfAborted();
    prompts.push(prompt);
    const messages = JSON.parse(
      prompt.slice(prompt.lastIndexOf("\n\n") + 2),
    ) as {
      english: string;
    }[];
    const answers = messages.map(
      (each) => `${lang.toUpperCase()} ${each.english}`,
    );
    switch (mode()) {
      case "no-array":
        return "Sorry, I cannot help with that.";
      case "short":
        return JSON.stringify(answers.slice(1));
      default:
        return `Here are the translations:\n\`\`\`json\n${JSON.stringify(answers)}\n\`\`\`\nLet me know if you need more.`;
    }
  };
  return { complete, prompts };
}
