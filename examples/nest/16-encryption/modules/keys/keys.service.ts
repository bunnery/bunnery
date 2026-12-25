/** Where the app keeps its private keys: a stand-in for a configuration service reading a secret store. */
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { Injectable } from "@nestjs/common";

/** A key pair per team, made for this run. A real one is made once, with `bunx @bunnery/encryption keygen`. */
export const KEY_PAIRS = {
  main: generateEncryptionKeys({ id: "main" }),
  teamA: generateEncryptionKeys({ id: "team-a" }),
  teamB: generateEncryptionKeys({ id: "team-b" }),
};

@Injectable()
export class KeysService {
  /** How many times the module asked for the keys: its factory runs once. */
  reads = 0;

  /** The private keys `EncryptionModule.forRootAsync()` is given. */
  privateKeys(): string {
    this.reads += 1;
    return KEY_PAIRS.main.privateKey;
  }
}
