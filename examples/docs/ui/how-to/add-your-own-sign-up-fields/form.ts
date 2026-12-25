import type { AuthUiConfig } from "@bunnery/ui/auth/browser";

// What the sign-up page reads before it draws the form: your fields, with
// their rules from authFields() and their wording from authUi().
const response = await fetch("http://localhost:3000/auth/config.json");
const config = (await response.json()) as AuthUiConfig;
for (const field of config.description.signUp.fields) {
  const label = config.fields[field.name]?.label ?? field.label;
  const rules = [field.required ? "required" : "optional"];
  if (field.maxLength !== null)
    rules.push(`at most ${field.maxLength} letters`);
  if (field.min !== null) rules.push(`from ${field.min} to ${field.max}`);
  if (field.options !== null) {
    rules.push(field.options.map((option) => option.value).join(" or "));
  }
  console.log(`${label}: ${field.type}, ${rules.join(", ")}`);
}
