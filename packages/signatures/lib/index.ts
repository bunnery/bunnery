/**
 * `@bunnery/signatures`: signed HTTP requests and proof of possession. The
 * root runs in a browser and in Bun, on WebCrypto, and makes what a server
 * checks; `./server` checks it.
 */
export { createClientAssertion } from "./assertion";
export { signatureBase } from "./base";
export { contentDigest } from "./digest";
export { createDpopProof } from "./dpop";
export { parseSignatureInput, serializeSignatureInput } from "./input";
export { signRequest } from "./sign";
export { jwkThumbprint } from "./thumbprint";
export type {
  ClientAssertionOptions,
  DpopProofOptions,
  ReplayStore,
  SignatureInput,
  SignatureParams,
  SignedMessage,
  SignRequestOptions,
  ThumbprintJwk,
} from "./types";
