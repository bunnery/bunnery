import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

// The public key, as the server wrote it on the page.
const button = document.querySelector("button")!;
const publicKeys = button.dataset.publicKey!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);

async function download(url: string) {
  const response = await secureFetch(url);
  const file = await response.blob();
  const { headers } = response;
  const field = headers.get("content-disposition") ?? "";
  const named = /filename="?([^";]+)/.exec(field);

  // Save the opened file, as any other download.
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = named?.[1] ?? "report.txt";
  link.click();
  URL.revokeObjectURL(link.href);
}

button.addEventListener("click", () => {
  void download("/api/reports/42");
});
