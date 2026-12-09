// Options with defaults, in a shape the compiler can prove.
interface SendOptions {
  retries: number;
  timeout: number;
  compress: boolean;
}

const DEFAULTS: SendOptions = {
  retries: 3,
  timeout: 5_000,
  compress: true,
};

// Name every field once, instead of spreading.
function resolve(given: Partial<SendOptions>): SendOptions {
  return {
    retries: given.retries ?? DEFAULTS.retries,
    timeout: given.timeout ?? DEFAULTS.timeout,
    compress: given.compress ?? DEFAULTS.compress,
  };
}

// Resolve when the app starts, then read per request.
const options = resolve({ timeout: 1_000 });

function describe(body: string): string {
  const { retries, timeout } = options;
  return `${body}: ${retries} tries, ${timeout} ms`;
}

console.log(describe("order 42"));
console.log(resolve({ compress: false }));
