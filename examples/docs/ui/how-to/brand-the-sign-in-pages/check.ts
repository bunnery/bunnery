import type { AuthUiConfig } from "@bunnery/ui/auth/browser";

// What every page reads before it draws: your brand and your words.
const response = await fetch("http://localhost:3000/auth/config.json");
const config = (await response.json()) as AuthUiConfig;
console.log(`Name: ${config.brand?.name}`);
console.log(`Logo: ${config.brand?.logo?.split(",")[0]}`);
console.log(`Home link: ${config.brand?.homeUrl}`);
for (const [key, text] of Object.entries(config.i18n?.messages.en ?? {})) {
  console.log(`${key}: ${text}`);
}
