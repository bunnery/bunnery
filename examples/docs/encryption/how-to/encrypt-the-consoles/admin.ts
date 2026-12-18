/// <reference lib="dom" />
import type { mountJobsUi as MountJobsUi } from "@bunnery/ui/jobs/mount";
import { createEncryptor } from "@bunnery/encryption";

const element = document.getElementById("jobs")!;
const { module, publicKey } = element.dataset;

// The console's module, from the address the server wrote on the element.
const { mountJobsUi } = (await import(module!)) as {
  mountJobsUi: typeof MountJobsUi;
};

mountJobsUi(element, {
  apiBase: "/admin/jobs-api",
  basePath: "/admin/jobs",
  encryptor: createEncryptor({ publicKeys: publicKey! }),
});
