import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import type { Routes } from "./api.gen";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// No manifest: the routes by name, checked against Routes.
const routes: (keyof Routes)[] = ["POST /cards"];
export const seal = encryptRoutes(encryptor, { routes });
