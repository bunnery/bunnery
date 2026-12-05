import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache<Record<string, string>>({
  driver: memoryDriver(),
  ttl: 2_000, // in milliseconds: two seconds
});

// A slow service: it takes one second to answer.
async function askTheWeatherService(city: string) {
  console.log(`Asking the weather service: ${city}`);
  await Bun.sleep(1_000);
  return "31°C and sunny";
}

async function showForecast(city: string) {
  const key = `weather:${city}`;
  const load = () => askTheWeatherService(city);
  const forecast = await cache.getOrSet(key, load);
  console.log(`${city}: ${forecast}`);
}

await showForecast("Lagos");
await showForecast("Lagos");
await showForecast("Lagos");

console.log("Waiting three seconds...");
await Bun.sleep(3_000);
await showForecast("Lagos");

await cache.close();
