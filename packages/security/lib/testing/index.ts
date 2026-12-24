/**
 * Testing with @bunnery/security (`@bunnery/security/testing`):
 *
 * - the security store kit: the conformance suite every
 *   driver passes, and a store that fails on demand for the engine's
 *   degraded-mode tests. It imports `bun:test`, so this entry is for test
 *   files;
 * - hosted CAPTCHAs without the network: the providers' published test
 *   keys, a fake verifier speaking their protocols, and the provider
 *   conformance suite (which imports `bun:test`);
 * - attack simulators: request lists for an app to run against
 *   its own policy, the runner that reports their outcomes, and the fakes
 *   they need (no DNS, no network). Their module imports no test runner.
 */ export { runSecurityStoreConformance } from "./conformance";
export type {
  StoreConformanceCrossProcess,
  StoreConformanceFactory,
  StoreConformanceInstance,
  StoreConformanceOptions,
} from "./conformance";
export { faultyStore } from "./faulty";
export {
  type CaptchaKeyPair,
  fakeCaptchaVerifier,
  type FakeCaptchaCall,
  type FakeCaptchaProtocol,
  type FakeCaptchaScript,
  type FakeCaptchaVerifier,
  type FakeCaptchaVerifierOptions,
  HCAPTCHA_TEST_KEYS,
  RECAPTCHA_V2_TEST_KEYS,
  TURNSTILE_TEST_KEYS,
} from "./captcha";
export {
  type CaptchaConformanceOptions,
  type CaptchaConformanceTarget,
  runCaptchaProviderConformance,
} from "./captchaConformance";
export type { FaultyStoreOptions, StoreOperation } from "./faulty";
export {
  CRAWLER_USER_AGENTS,
  PROBE_PATHS,
  accountEnumeration,
  addressRotation,
  apiKeyAbuse,
  burst,
  crawl,
  credentialStuffing,
  crossSitePosts,
  disposableSignups,
  distributedGuessing,
  enumerationLeaks,
  fetchTarget,
  forwardedForSpoof,
  handlerTarget,
  ipv6InPrefix,
  ipv6Rotation,
  keyCardinalityFlood,
  lowAndSlow,
  nthAddress,
  paced,
  passwordSpraying,
  pathScan,
  probeAnswers,
  runAttack,
  sequence,
  spoofedCrawler,
  staticCrawlerResolver,
} from "./simulators";
export type {
  Attack,
  AttackRequest,
  AttackResult,
  AttackTarget,
  FetchableApp,
  ProbeAnswer,
  RunAttackOptions,
  ServeHandler,
  SignInAttackOptions,
} from "./simulators";
