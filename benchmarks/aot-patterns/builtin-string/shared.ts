/** Requests whose URL is split by hand, as a router does on every request. */
export const REQUESTS: Request[] = [
  new Request("http://localhost/static"),
  new Request("http://localhost/user/42?x=1"),
  new Request("https://example.com/r9/7#top"),
  new Request("http://localhost/mw/hit?a=1&b=2"),
];
