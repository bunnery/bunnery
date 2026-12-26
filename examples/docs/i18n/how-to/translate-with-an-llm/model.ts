// A stand-in for a language model, so this runs without a key: it
// knows the German of two sentences, and answers as a model would,
// with a JSON array of strings in a code fence.
const german: Record<string, string> = {
  "Hello, {name}!": "Hallo, {name}!",
  "{count, plural, one {# item} other {# items}} in your basket":
    "{count, plural, one {# Artikel} other {# Artikel}} im Warenkorb",
};

/** Answers a prompt: the German of each sentence it names, in order. */
export async function complete(prompt: string) {
  const asked = Object.keys(german)
    .filter((english) => prompt.includes(JSON.stringify(english)))
    .toSorted((a, b) => prompt.indexOf(a) - prompt.indexOf(b));
  console.log(`  the model was asked for ${asked.length} messages`);
  const answer = JSON.stringify(asked.map((english) => german[english]));
  const fence = "```";
  return `${fence}json\n${answer}\n${fence}`;
}
