// The control: a host page that calls the docs API with the embed's client
// alone, and renders none of its screens.
import { createDocsClient } from "@bunnery/ui/docs/embed/client";

export async function documentTitle(): Promise<string> {
  const client = createDocsClient({ base: "/admin/api", csrfHeader: null });
  const doc = await client.request<{ info: { title: string } }>(
    "GET",
    "/openapi.json",
  );
  return doc.info.title;
}
