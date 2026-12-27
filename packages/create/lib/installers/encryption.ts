/** The `encryption` module: requests and replies encrypted end to end, on @bunnery/encryption. */
import type { Installer, InstallerPart } from "../installer";

/** The setting that holds the server's private keys. */
export const ENCRYPTION_PRIVATE_KEYS = "ENCRYPTION_PRIVATE_KEYS";

/** How a key pair for {@link ENCRYPTION_PRIVATE_KEYS} is made. */
export const MAKE_KEYS = "bunx @bunnery/encryption keygen";

/** The hint the settings' check gives when the keys are missing or wrong. */
const HOW = `make a key pair with \`${MAKE_KEYS}\``;

/** The settings' and the tests' lines, the same on every base. */
const SETTINGS = {
  // Written as `bun fmt` writes them, so the app's format check passes.
  env: [
    `${ENCRYPTION_PRIVATE_KEYS}: z`,
    "  .string({",
    "    error:",
    `      "is not set; ${HOW}",`,
    "  })",
    "  .startsWith(",
    '    "bxk1.",',
    `    "must be private keys (bxk1.…); ${HOW}",`,
    "  )",
    "  .refine((value) => !/change-me/i.test(value), {",
    "    message:",
    `      "is still the example's placeholder; ${HOW}",`,
    "  }),",
  ],
  "test-imports": [
    'import { generateEncryptionKeys } from "@bunnery/encryption/server";',
  ],
  "test-env": [
    "// A key pair made for this run, for the encrypted routes.",
    `Bun.env.${ENCRYPTION_PRIVATE_KEYS} = generateEncryptionKeys().privateKey;`,
  ],
} as const;

/** What the module adds on every base: its dependencies, settings, package line and setup step. */
const SHARED = {
  dependencies: ["@bunnery/encryption"],
  env: {
    title: "Encryption",
    keys: [
      {
        name: ENCRYPTION_PRIVATE_KEYS,
        description: `The private keys that open the encrypted requests (src/encryption.ts); the first is the current one, whose public key GET /encryption-keys answers. The app refuses to start without them.\nMake a pair with \`${MAKE_KEYS}\`, which prints this line and ENCRYPTION_PUBLIC_KEY, the frontend's key (not a secret).`,
        requirement: { kind: "required" },
        values: "private keys (bxk1.…), comma-separated, the current one first",
        example: "bxk1.change-me",
        secret: true,
      },
    ],
  },
  packages: [
    "**@bunnery/encryption**: requests and their answers encrypted end to end with the app's public key, so a proxy or a request log between the two sees ciphertext (https://bunnery.kingsleyweb.net/encryption/).",
  ],
  setup: [
    `Make a key pair with \`${MAKE_KEYS}\` and put its ${ENCRYPTION_PRIVATE_KEYS} line in .env; copy .env.example to .env first if there is no .env.`,
  ],
} satisfies Partial<InstallerPart>;

/** On a @bunnery/common app: `src/encryption.ts` and the encrypting client. */
const onCommon: InstallerPart = {
  ...SHARED,
  templates: ["modules/encryption"],
  snippets: {
    imports: ['import { installEncryption } from "./encryption";'],
    install: ["installEncryption(app);"],
    ...SETTINGS,
  },
  layout: [
    "`src/encryption.ts`: the private keys, `GET /encryption-keys` and `POST /secure/echo`, which takes encrypted requests only.",
    "`src/client/encrypted.ts`: the typed client, encrypting the routes behind `encryptedRoute()`.",
  ],
  rules: [
    "**A route that takes encrypted requests** has `encryptedRoute(decryptor)` ahead of its validator; run `bun run gen:client` after adding one, so the typed client's map marks it and `createEncryptedApi()` encrypts it.",
    "**The private keys never leave the server**: never commit `ENCRYPTION_PRIVATE_KEYS` or send it to a browser. To replace a key, put the new one first and keep the old one after it until nothing uses it.",
  ],
};

/** On a NestJS app: @bunnery/nest's `EncryptionModule`, in `AppEncryptionModule`, and the encrypting client. */
const onNest: InstallerPart = {
  ...SHARED,
  templates: ["modules-nest/encryption"],
  snippets: {
    imports: [
      'import { AppEncryptionModule } from "./encryption/encryption.module";',
    ],
    install: ["AppEncryptionModule,"],
    ...SETTINGS,
  },
  layout: [
    "`src/encryption/`: `AppEncryptionModule`, the private keys on @bunnery/nest's `EncryptionModule`, `GET /encryption-keys` and `POST /secure/echo`, which takes encrypted requests only.",
    "`src/client/encrypted.ts`: the typed client, encrypting the routes marked `@Encrypted()`.",
  ],
  rules: [
    "**A route that takes encrypted requests** has `@Encrypted()` from @bunnery/nest's `./encryption` above its `@Validate()`; run `bun run gen:client` after adding one, so the typed client's map marks it and `createEncryptedApi()` encrypts it.",
    "**The private keys never leave the server**: never commit `ENCRYPTION_PRIVATE_KEYS` or send it to a browser. To replace a key, put the new one first and keep the old one after it until nothing uses it.",
  ],
};

/** @bunnery/encryption: `GET /encryption-keys`, `POST /secure/echo` behind `encryptedRoute()`, and an encrypting typed client. */
// Each base has its own part; the shared one is `SHARED`.
export const encryptionModule: Installer = (selection) =>
  selection.base === "nest" ? onNest : onCommon;
