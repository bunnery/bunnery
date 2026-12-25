/**
 * The CAPTCHA score histogram's buckets, each its upper bound as the
 * `captcha.score` counter's `le` dimension carries it: @bunnery/security's
 * `CAPTCHA_SCORE_BUCKETS` (which the browser cannot import; a test holds
 * the two equal).
 */
export const SCORE_BUCKETS: readonly string[] = [
  "0.1",
  "0.2",
  "0.3",
  "0.4",
  "0.5",
  "0.6",
  "0.7",
  "0.8",
  "0.9",
  "1.0",
];
