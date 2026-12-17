/**
 * `@bunnery/nest/encryption`: encrypted requests and replies, and
 * encrypted gateways, on a Nest application. Needs `@bunnery/encryption` (an optional peer of
 * @bunnery/nest, needed by this subpath only).
 *
 * ```ts
 * @Module({ imports: [EncryptionModule.forRoot({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! })] })
 * export class AppModule {}
 *
 * @Post("payments") @Encrypted() pay(@Body() body: PaymentDto) {}
 * ```
 */
export { DECRYPTOR } from "./encryption.constants";
export { Encrypted, InjectDecryptor } from "./encryption.decorator";
export type {
  DecryptorSource,
  EncryptedOptions,
  EncryptionModuleAsyncOptions,
  EncryptionModuleOptions,
  EncryptionModuleSettings,
} from "./encryption.interface";
export { EncryptionModule } from "./encryption.module";
