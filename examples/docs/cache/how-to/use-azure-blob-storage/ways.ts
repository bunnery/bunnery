import { azureBlobDriver } from "@bunnery/cache";

// 1. Shared Key: the account key signs every request.
export const withKey = azureBlobDriver({
  connection: {
    accountName: "myacct",
    accountKey: Bun.env.AZURE_STORAGE_KEY,
    container: "cache",
  },
});

// 2. A SAS: no account key; it needs read, write, delete and list (sp=rwdl).
export const withSas = azureBlobDriver({
  connection: {
    endpoint: "https://myacct.blob.core.windows.net",
    container: "cache",
    sasToken: Bun.env.AZURE_STORAGE_SAS,
  },
});

// 3. Microsoft Entra ID: a bearer token, asked for on every request.
//    Cache it yourself, or pass `credential` from @azure/identity.
export const withToken = azureBlobDriver({
  url: "azure://myacct.blob.core.windows.net/cache",
  connection: { token: () => Bun.env.AZURE_STORAGE_TOKEN ?? "" },
});
