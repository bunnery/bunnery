// The control: a host page that calls the docs API with the embed's client
// alone, and renders none of its screens.
import { createDocsClient } from "@bunnery/ui/docs/embed/client";

export async function documentTitle(): Promise<string> {
  const client = createDocsClient({ base: "/admin/api", csrfHeader: null });
  // The answer is JSON: read the title out of it.
  const doc = await client.request("GET", "/openapi.json");
  const info =
    typeof doc === "object" && doc !== null && !Array.isArray(doc)
      ? doc.info
      : undefined;
  const title =
    typeof info === "object" && info !== null && !Array.isArray(info)
      ? info.title
      : undefined;
  return typeof title === "string" ? title : "";
}
